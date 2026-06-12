# Paar Phase 3B: Async Scribe Cutover + Browser Unification — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Scribe the sole graph writer, run it asynchronously behind the interviewer, migrate the live browser interview off its own client-side engine onto the server engine, and retire the legacy json-ops path — without changing interview quality or the local-first privacy model.

**Architecture:** Split the server engine turn into two stateless endpoints — `POST /engine/interview` (the hot path: interviewer reply, streamed) and `POST /engine/scribe` (background: graph/hypotheses/memory + move/focus/session-end). The browser calls interview first (renders immediately), then fires scribe (serialized, applied when it lands). **State reconciliation = Option B:** each endpoint applies its ops server-side and returns the updated *domain* `stateAfter`; the browser **deep-merges only that endpoint's owned slices** into its localStorage state, preserving client-only fields (`version`, `local` provider config, `session.startedAt`/`opened`). Apply logic lives in exactly one place (the server); the client is pure persistence + render. Demo mode stays fully client-side.

**Why Option B (locked decision):** (1) Local-first — the server is stateless and must not own provider config / schema version; (2) Async race-safety — a slow Scribe response carries a stale copy of fields it doesn't own, so full-state overwrite causes lost updates when the user races ahead; merging only owned, *disjoint* slices is conflict-free by construction; (3) No drift — apply happens once on the server, so there's no second client applier to keep in sync (the live dual-engine bug this whole phase eliminates).

**Tech Stack:** Node 18+ CommonJS (engine/server, tested with `node --test`), browser ES modules (client, manually verified + exercised by the synth harness). Spec: `docs/superpowers/specs/2026-06-11-paar-phase3-scribe-cutover-design.md` (§3.0–3.4, §6, §9 steps 3–6). Predecessor merged: Phase 3A (caching + opt-in persistence).

**Conventions:** Create branch `phase3b-async-cutover` off `main` before Task 1. Run tests with `npm test` (baseline at start of this plan: 62 pass). Append to every commit message: `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

**Owned state slices (the merge contract):**
- **Interviewer owns:** `transcript`, `session.turnCount`.
- **Scribe owns:** `graph`, `hypotheses`, `experiments`, `memory`, `session.currentFocus`, `session.moveHistory`.
- **Client-only (never sent as domain, never overwritten):** `version`, `local`, `session.startedAt`, `session.lastSeenAt`, `session.opened`, `narrative`.

---

## Phase 1 — Additive server-side (keeps `/engine/turn` and the browser untouched)

### Task 1: Add the `note_turn` Scribe tool (move / focus / session-end)

The Scribe gains one tool that records session-process facts the legacy json-ops used to emit: which sobering move Paar made, what node is in focus, and whether the session wrapped. `translate` is extended to return an array of ops (a single tool call can yield both a `move` and a `focus` op); `runScribe` surfaces `sessionComplete` separately.

**Files:**
- Modify: `engine/schemas.js` (`buildScribeTools`)
- Modify: `engine/scribe.js` (`translate`, `toolCallsToOpsDetailed`, `runScribe`, new `translateNoteTurn`)
- Modify: `tests/engine/scribe.test.js`
- Modify: `tests/engine/schemas.test.js`

- [ ] **Step 1: Write failing tests**

Add to `tests/engine/scribe.test.js` (it imports `toolCallsToOps`, `toolCallsToOpsDetailed`; add `runScribe` if not already imported):

```js
test("note_turn yields move + focus ops", () => {
  const ops = toolCallsToOps([{
    name: "note_turn",
    args: { move: "evidence", focus: { trunk: "skills", branch: "skills.analysis", node_id: "n1" } }
  }]);
  const move = ops.find(o => o.op === "move");
  const focus = ops.find(o => o.op === "focus");
  assert.equal(move.id, "evidence");
  assert.equal(move.trunk, "skills");
  assert.equal(focus.nodeId, "n1");
  assert.equal(focus.trunk, "skills");
  assert.equal(focus.branch, "skills.analysis");
});

test("note_turn with only move yields a single move op", () => {
  const ops = toolCallsToOps([{ name: "note_turn", args: { move: "comparison" } }]);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, "move");
  assert.equal(ops[0].id, "comparison");
});

test("runScribe surfaces sessionComplete from note_turn", async () => {
  const fakeProvider = async () => ({
    toolCalls: [{ name: "note_turn", args: { session_complete: true } }],
    model: "m", usage: null
  });
  const result = await runScribe(
    { lastExchange: { user: "x", paar: "y" }, existingNodeIndex: [], openHypotheses: [], taxonomy: { trunks: [] } },
    { providerCall: fakeProvider, model: "m" }
  );
  assert.equal(result.sessionComplete, true);
});

test("runScribe sessionComplete defaults false with no note_turn", async () => {
  const fakeProvider = async () => ({ toolCalls: [], model: "m", usage: null });
  const result = await runScribe(
    { lastExchange: { user: "x", paar: "y" }, existingNodeIndex: [], openHypotheses: [], taxonomy: { trunks: [] } },
    { providerCall: fakeProvider, model: "m" }
  );
  assert.equal(result.sessionComplete, false);
});
```

Add to `tests/engine/schemas.test.js`:

```js
test("buildScribeTools includes note_turn with move/focus/session_complete", () => {
  const tools = buildScribeTools();
  const noteTurn = tools.find(t => t.name === "note_turn");
  assert.ok(noteTurn, "note_turn tool present");
  assert.ok(noteTurn.parameters.properties.move);
  assert.ok(noteTurn.parameters.properties.focus);
  assert.ok(noteTurn.parameters.properties.session_complete);
});
```

- [ ] **Step 2: Run tests to verify failure**

Run: `node --test tests/engine/scribe.test.js tests/engine/schemas.test.js`
Expected: FAIL — `note_turn` unknown / tool absent / `result.sessionComplete` undefined.

- [ ] **Step 3: Add the tool to `engine/schemas.js`**

In `buildScribeTools`, append this entry to the returned array (after `note_memory`):

```js
    {
      name: "note_turn",
      description:
        "Record session-process facts about the exchange you just read: which sobering move Paar made, which node is now in focus, and whether the session has wrapped. This is descriptive bookkeeping (what happened), not a directive. Emit at most once per exchange. Omit fields that don't apply.",
      parameters: {
        type: "object",
        properties: {
          move: {
            type: "string",
            enum: ["evidence", "origin", "comparison", "transferability", "cost", "obsolescence", "falsifiability", "avoidance", "contradiction"],
            description: "The sobering move Paar made this turn, if identifiable."
          },
          focus: {
            type: "object",
            description: "The node Paar is now focused on.",
            properties: {
              trunk: { type: "string" },
              branch: { type: "string" },
              node_id: { type: "string", description: "An id from existing_node_index, or the id you just upserted." }
            }
          },
          session_complete: {
            type: "boolean",
            description: "True only if this exchange was a wrap/close (Paar delivered a closing synthesis or the user asked to stop/finish)."
          }
        }
      }
    }
```

- [ ] **Step 4: Extend `engine/scribe.js`**

Add the `note_turn` case to `translate` (before `default`):

```js
    case "note_turn":         return translateNoteTurn(args);
```

Add the translator function (near the other `translate*` functions):

```js
function translateNoteTurn(args) {
  const ops = [];
  if (args.move) {
    ops.push({ op: "move", id: args.move, trunk: args.focus?.trunk || null, branch: args.focus?.branch || null });
  }
  if (args.focus?.node_id) {
    ops.push({ op: "focus", trunk: args.focus.trunk || null, branch: args.focus.branch || null, nodeId: args.focus.node_id });
  }
  return ops; // array; toolCallsToOpsDetailed flattens
}
```

Update `toolCallsToOpsDetailed` to flatten array returns. Replace the `try { const op = translate(...); if (op) ops.push(op); }` block with:

```js
    try {
      const op = translate(name, call.args);
      if (Array.isArray(op)) ops.push(...op);
      else if (op) ops.push(op);
    } catch (err) {
      errors.push(`tool ${name}: ${err.message}`);
    }
```

In `runScribe`, after computing `{ ops, errors }`, derive `sessionComplete` and add it to the returned object:

```js
  const rawToolCalls = result.toolCalls || [];
  const { ops, errors } = toolCallsToOpsDetailed(rawToolCalls);
  const sessionComplete = rawToolCalls.some(c => c?.name === "note_turn" && c.args?.session_complete === true);
  return {
    ops,
    errors,
    sessionComplete,
    rawToolCalls,
    model: result.model,
    usage: result.usage || null,
    latencyMs: result.latencyMs || null,
    reasoningText: result.reasoningText || ""
  };
```

- [ ] **Step 5: Run tests**

Run: `node --test tests/engine/scribe.test.js tests/engine/schemas.test.js`
Expected: PASS. Then `npm test` → all pass, `fail 0`.

- [ ] **Step 6: Commit**

```
git add engine/schemas.js engine/scribe.js tests/engine/scribe.test.js tests/engine/schemas.test.js
git commit -m "scribe: add note_turn tool (move/focus/session-end recording)" -m "The Scribe now records the session-process facts the legacy json-ops emitted: move made, node in focus, and session-complete. translate can return an op array; runScribe surfaces sessionComplete." -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Add the `POST /engine/interview` endpoint (streamed interviewer reply)

A stateless endpoint that runs only the interviewer and returns its reply plus the updated interviewer-owned slices. Streams tokens via SSE (preserving today's UX), ending with a `done` event carrying the final text + `stateAfter`. Persistence is opt-in (reuses Phase 3A's gating).

**Files:**
- Modify: `server.js` (new `handleInterview`, router wiring, helper reuse)

Context (current `server.js`): `handleEngineTurn` builds `system = buildSystemBlocks(...)`, `messages = toMessages(...)`, resolves model, increments `turnCount` + pushes the user message into `stateBefore.transcript`. `makeSseSink(res, provider, request)` already exists for `/v1/messages` streaming. `startSSE`/`writeSSE`/`json`/`readBody`/`normalizeState`/`toMessages`/`resolveProvider`/`resolveModel`/`writeRun`/`redactEngineRequest` all exist. `TRACE_PERSIST` const exists.

- [ ] **Step 1: Add `handleInterview` to `server.js`**

```js
async function handleInterview(req, res) {
  let body;
  try { body = JSON.parse(await readBody(req)); }
  catch (err) { return json(res, 400, { error: err.message || "Invalid JSON body" }); }

  const provider = resolveProvider();
  const persist = TRACE_PERSIST || body.debug === true;
  const stateBefore = normalizeState(body.state || {});
  const message = String(body.message || "").trim();
  if (message) {
    stateBefore.transcript.push({ role: "user", content: message, ts: Date.now() });
    stateBefore.session.turnCount += 1;
  }

  const role = "interviewer";
  const model = resolveModel({ role, requestedModel: body.model || stateBefore.local?.model, provider });
  const request = {
    model,
    system: buildSystemBlocks({ user: stateBefore.user, state: stateBefore }),
    messages: toMessages(stateBefore.transcript),
    maxTokens: Number(body.maxTokens || body.max_tokens || 1800),
    temperature: body.temperature === undefined ? 0.55 : Number(body.temperature),
    role
  };

  if (!provider.configured) {
    startSSE(res);
    writeSSE(res, "error", { message: `${provider.envKey} not set`, provider: provider.id });
    return res.end();
  }

  startSSE(res);
  let fullText = "";
  const finish = async (text) => {
    const stateAfter = JSON.parse(JSON.stringify(stateBefore));
    stateAfter.transcript.push({ role: "paar", content: text, raw: text, ts: Date.now() });
    if (persist) {
      await writeRun({
        provider: provider.id, model, mode: "interview",
        request: redactEngineRequest(request),
        stateBefore, stateAfter, text
      }, { persist }).catch(() => {});
    }
    writeSSE(res, "done", {
      text,
      provider: provider.id,
      model,
      stateAfter: { transcript: stateAfter.transcript, session: { turnCount: stateAfter.session.turnCount } }
    });
    res.end();
  };

  try {
    if (provider.supportsStreaming) {
      return provider.stream(request, {
        onDelta(t) { fullText += t; writeSSE(res, "delta", { text: t }); },
        onReasoning(t) { if (STREAM_REASONING) writeSSE(res, "reasoning", { text: t }); },
        onDone({ text }) { finish(text || fullText); },
        onError({ message }) { writeSSE(res, "error", { message, provider: provider.id }); res.end(); }
      });
    }
    const result = await provider.complete(request);
    return finish(result.text);
  } catch (err) {
    writeSSE(res, "error", { message: err.message || "Interviewer request failed", provider: provider.id });
    res.end();
  }
}
```

- [ ] **Step 2: Wire the route**

In the request router, add (after the `/engine/turn` route):

```js
    if (req.method === "POST" && url.pathname === "/engine/interview") {
      return handleInterview(req, res);
    }
```

- [ ] **Step 3: Verify it parses + suite still green**

Run: `node --check server.js` → no errors.
Run: `npm test` → 62 pass, 0 fail (no server unit tests exist; this confirms nothing else broke).

- [ ] **Step 4: Manual smoke (requires a running server with a key — document if unavailable)**

With the server running (`ANTHROPIC_API_KEY` set):
```
curl -N -s -X POST http://localhost:3000/engine/interview -H "content-type: application/json" -d '{"message":"I am a structural engineer.","state":{}}'
```
Expected: SSE `delta` events, then a `done` event whose data contains `text` and `stateAfter.transcript` (with the user + paar messages) and `stateAfter.session.turnCount === 1`. If no key, note as a deferred manual check.

- [ ] **Step 5: Commit**

```
git add server.js
git commit -m "server: add POST /engine/interview (streamed interviewer hot path)" -m "Stateless endpoint runs only the interviewer, streams tokens, and ends with a done event carrying the reply plus the interviewer-owned stateAfter slices (transcript, session.turnCount). Persistence opt-in. /engine/turn untouched." -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Add the `POST /engine/scribe` endpoint (background graph writer)

A stateless endpoint that runs the Scribe on a given exchange, applies the Scribe ops, and returns the Scribe-owned `stateAfter` slices plus `sessionComplete`. Non-streaming JSON.

**Files:**
- Modify: `server.js` (new `handleScribe`, router wiring)

- [ ] **Step 1: Add `handleScribe` to `server.js`**

```js
async function handleScribe(req, res) {
  let body;
  try { body = JSON.parse(await readBody(req)); }
  catch (err) { return json(res, 400, { error: err.message || "Invalid JSON body" }); }

  const provider = resolveProvider();
  if (!provider.configured) {
    return json(res, 503, { error: `${provider.envKey} not set`, provider: provider.id });
  }
  const persist = TRACE_PERSIST || body.debug === true;
  const stateBefore = normalizeState(body.state || {});
  const exchange = {
    user: String(body.exchange?.user || ""),
    paar: String(body.exchange?.paar || "")
  };

  try {
    const scribeModel = resolveModel({ role: "scribe", requestedModel: body.model || stateBefore.local?.model, provider });
    const scribeView = deriveScribeView(stateBefore, exchange);
    const scribeResult = await runScribe(scribeView, {
      providerCall: (r) => provider.complete(r),
      model: scribeModel
    });
    const applied = applyOpsToState(stateBefore, scribeResult.ops);
    const stateAfter = applied.state;

    if (persist) {
      const tick = buildTick({ userMessage: exchange.user, state: stateBefore });
      tick.paarText = exchange.paar;
      tick.scribe = scribeResult;
      tick.applied = applied.applied;
      tick.rejected = applied.rejected;
      await persistTick(tick).catch(() => {});
    }

    return json(res, 200, {
      ops: applied.applied,
      rejected: applied.rejected,
      sessionComplete: scribeResult.sessionComplete === true,
      usage: scribeResult.usage || null,
      model: scribeResult.model || scribeModel,
      stateAfter: {
        graph: stateAfter.graph,
        hypotheses: stateAfter.hypotheses,
        experiments: stateAfter.experiments,
        memory: stateAfter.memory,
        session: {
          currentFocus: stateAfter.session.currentFocus,
          moveHistory: stateAfter.session.moveHistory
        }
      }
    });
  } catch (err) {
    return json(res, Number(err.status || 502), { error: err.message || "Scribe request failed", provider: provider.id });
  }
}
```

- [ ] **Step 2: Wire the route**

In the router, after the `/engine/interview` route:

```js
    if (req.method === "POST" && url.pathname === "/engine/scribe") {
      return handleScribe(req, res);
    }
```

- [ ] **Step 3: Verify**

Run: `node --check server.js` → no errors.
Run: `npm test` → 62 pass, 0 fail.

- [ ] **Step 4: Manual smoke (requires running server + key; document if unavailable)**

```
curl -s -X POST http://localhost:3000/engine/scribe -H "content-type: application/json" -d '{"exchange":{"user":"I am a structural engineer who also does standup.","paar":"Tell me about the last time your structural judgment was tested."},"state":{}}'
```
Expected: 200 JSON with `ops` (upsert/hypothesis/memory + possibly move/focus), `sessionComplete` (boolean), and `stateAfter.graph.nodes` populated. If no key, note as deferred.

- [ ] **Step 5: Commit**

```
git add server.js
git commit -m "server: add POST /engine/scribe (background graph writer)" -m "Stateless endpoint runs the Scribe on an exchange, applies its ops, and returns the Scribe-owned stateAfter slices (graph, hypotheses, experiments, memory, currentFocus, moveHistory) plus sessionComplete. Non-streaming. Persistence opt-in." -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: End-to-end harness check of the split endpoints (additive phase gate)

Before touching the browser, prove the two endpoints compose into a correct session via the synth harness (which currently drives `/engine/turn`). Add a temporary parallel harness mode, OR verify manually. This task is verification only.

**Files:** none (verification; any harness edit happens in Task 9).

- [ ] **Step 1: Manual two-phase session probe (requires server + key)**

With the server running (`PAAR_TRACE=1`):
```
# interview turn 1
curl -N -s -X POST http://localhost:3000/engine/interview -H "content-type: application/json" -d '{"message":"I run product at a fintech startup.","state":{}}'
# take the done event's text as PAAR, then scribe on the exchange:
curl -s -X POST http://localhost:3000/engine/scribe -H "content-type: application/json" -d '{"exchange":{"user":"I run product at a fintech startup.","paar":"<PAAR text>"},"state":{ <the interview done event stateAfter merged> }}'
```
Expected: interview returns a real question + `stateAfter.transcript`; scribe returns graph nodes + (often) a `move`/`focus` op and `sessionComplete:false`. Confirm `usage.cachedInputTokens` is present (caching carried over from Phase 3A).

- [ ] **Step 2: Report** the observed behavior (or note deferral if no key). No commit.

> **PHASE 1 CHECKPOINT:** The server now has `/engine/interview` + `/engine/scribe` + `note_turn`, all additive; `/engine/turn` and the browser are unchanged; 62 tests pass. This is independently mergeable. Recommended: pause for review here before the browser cutover.

---

## Phase 2 — Browser cutover (live path onto the split endpoints; demo stays client-side)

### Task 5: Client state-merge helpers (Option B reconciliation)

Pure functions that merge a server endpoint's owned `stateAfter` slices into the client's localStorage state, preserving client-only fields. These are the heart of Option B.

**Files:**
- Modify: `js/storage.js` (add `mergeInterviewResult`, `mergeScribeResult` and a `setState` that persists a full state object)

- [ ] **Step 1: Add merge helpers to `js/storage.js`**

```js
// Merge the interviewer-owned slices (transcript, session.turnCount) from a
// /engine/interview result into the current state, preserving everything else.
export function mergeInterviewResult(stateAfter) {
  const s = loadState();
  if (stateAfter?.transcript) s.transcript = stateAfter.transcript;
  if (stateAfter?.session && typeof stateAfter.session.turnCount === "number") {
    s.session.turnCount = stateAfter.session.turnCount;
  }
  saveState();
  return s;
}

// Merge the Scribe-owned slices from a /engine/scribe result. Touches only the
// Scribe's fields, so a late/stale response can never clobber transcript/turnCount.
export function mergeScribeResult(stateAfter) {
  const s = loadState();
  if (stateAfter?.graph) s.graph = stateAfter.graph;
  if (stateAfter?.hypotheses) s.hypotheses = stateAfter.hypotheses;
  if (stateAfter?.experiments) s.experiments = stateAfter.experiments;
  if (stateAfter?.memory) s.memory = stateAfter.memory;
  if (stateAfter?.session) {
    if ("currentFocus" in stateAfter.session) s.session.currentFocus = stateAfter.session.currentFocus;
    if (stateAfter.session.moveHistory) s.session.moveHistory = stateAfter.session.moveHistory;
  }
  saveState();
  return s;
}
```

(Note: `loadState`/`saveState` mutate the module-level `_state` singleton, so these merges operate on the live state and persist it. `version`, `local`, `session.startedAt/opened`, and `narrative` are never touched.)

- [ ] **Step 2: Send the full state to the server.** Confirm the client has a way to read its full state object to POST. `getState()` already returns the full state. The client will POST `getState()` as the `state` field. No new code needed here beyond confirming `getState` is exported (it is).

- [ ] **Step 3: Sanity check (node, optional)**

These are browser ESM helpers; the repo's `node --test` harness is CommonJS and does not import client ESM, so there is no automated unit test here. Verify by reading the code for the invariants: (a) `mergeInterviewResult` never writes graph/hypotheses; (b) `mergeScribeResult` never writes transcript/turnCount; (c) neither writes `version`/`local`/`session.startedAt`. Confirm `npm test` still shows 62 pass (these edits don't affect server tests).

- [ ] **Step 4: Commit**

```
git add js/storage.js
git commit -m "client: add Option-B merge helpers for interview/scribe results" -m "mergeInterviewResult merges only transcript + session.turnCount; mergeScribeResult merges only graph/hypotheses/experiments/memory/currentFocus/moveHistory. Client-only fields (version, local, session.startedAt/opened) are preserved; disjoint slices make async merges conflict-free." -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Client API helpers for the split endpoints

Add `callInterview` (consumes the SSE stream, resolves with `{text, stateAfter}`) and `callScribe` (JSON) to `js/api.js`.

**Files:**
- Modify: `js/api.js`

Context: `js/api.js` already has `readMessageStream(res, {onDelta, onReasoning})` for `/v1/messages` and `detectMode`. The interview stream uses the same `delta`/`reasoning` events plus a `done` event carrying `{text, stateAfter}` and an `error` event.

- [ ] **Step 1: Add `callInterview` and `callScribe`**

```js
export async function callInterview({ model, message, state, onDelta, onReasoning, signal }) {
  const mode = window.__paarMode || await detectMode();
  if (mode !== "local") throw new Error("Local server is not running. Start `npm start` and reload Paar.");
  const res = await fetch("/engine/interview", {
    method: "POST",
    headers: { "content-type": "application/json", "accept": "text/event-stream" },
    body: JSON.stringify({ model, message, state }),
    signal
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    if (res.status === 503) throw new Error("Local server is running but its model provider key is not configured.");
    throw new Error(`/engine/interview ${res.status}: ${t.slice(0, 300)}`);
  }
  return readInterviewStream(res, { onDelta, onReasoning });
}

export async function callScribe({ model, exchange, state, signal }) {
  const res = await fetch("/engine/scribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, exchange, state }),
    signal
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`/engine/scribe ${res.status}: ${t.slice(0, 300)}`);
  }
  return res.json(); // { ops, sessionComplete, usage, stateAfter }
}
```

Add `readInterviewStream` modeled on the existing `readMessageStream`, but capturing the `done` event's full payload (text + stateAfter):

```js
async function readInterviewStream(res, { onDelta, onReasoning }) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done = null;
  let errorMsg = null;
  while (true) {
    const { value, done: streamDone } = await reader.read();
    if (streamDone) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || "";
    for (const frame of frames) {
      const evMatch = frame.match(/^event:\s*(.+)$/m);
      const dataMatch = frame.match(/^data:\s*([\s\S]*)$/m);
      if (!dataMatch) continue;
      const event = evMatch ? evMatch[1].trim() : "message";
      let data; try { data = JSON.parse(dataMatch[1]); } catch { continue; }
      if (event === "delta" && data.text) onDelta?.(data.text);
      else if (event === "reasoning" && data.text) onReasoning?.(data.text);
      else if (event === "done") done = data;
      else if (event === "error") errorMsg = data.message || "Interviewer stream error";
    }
  }
  if (errorMsg) throw new Error(errorMsg);
  if (!done) throw new Error("Interviewer stream ended without a done event");
  return done; // { text, stateAfter, provider, model }
}
```

(If the existing `readMessageStream` already implements frame parsing you can factor a shared helper, but duplicating the small loop is acceptable — keep `readMessageStream` working for `/v1/messages`.)

- [ ] **Step 2: Verify** `node --check` isn't applicable to browser ESM with `import`; instead confirm no syntax errors by loading the app in a browser later (Task 8 manual check). `npm test` → 62 pass (unchanged).

- [ ] **Step 3: Commit**

```
git add js/api.js
git commit -m "client: add callInterview (SSE) and callScribe API helpers" -m "callInterview streams interviewer tokens and resolves with the done payload (text + interviewer stateAfter slices); callScribe posts an exchange and returns scribe ops + sessionComplete + scribe stateAfter slices." -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Rewrite `liveTurn` as the two-phase async flow + serialize the Scribe

Replace the client's `liveTurn` (which called `/v1/messages` + `parseOps` + `applyOps`) with: call `/engine/interview` → merge + render the reply immediately → fire `/engine/scribe` (serialized) → merge + render the graph when it lands → handle `sessionComplete`.

**Files:**
- Modify: `js/app.js` (`handleUserTurn`, `liveTurn` → removed/replaced, new scribe-queue, imports)

Context: today `handleUserTurn` does `({reply, ops} = await liveTurn()); applyOps(ops); paarSays(reply, ops); renderTranscript(); refreshSidePanel();`. The new live flow does NOT apply ops client-side (server already applied) — it merges server state and re-renders. Demo path is unchanged.

- [ ] **Step 1: Update imports in `js/app.js`**

Replace the `paar.js` and `api.js` imports:

```js
import { DEMO_SCRIPT } from "./paar.js";
import { callInterview, callScribe, detectMode } from "./api.js";
```

Add the merge helpers to the `storage.js` import:

```js
import {
  loadState, getState, saveState,
  setLocalConfig, setUser, resetSession, wipeAll,
  addTranscript, recordMove, setCurrentFocus,
  upsertNode, addEdge, logHypothesis, proposeExperiment, addMemory,
  mergeInterviewResult, mergeScribeResult,
  exportJSON, importJSON
} from "./storage.js";
```

(`callClaude`/`toMessages`/`buildSystemPrompt`/`parseOps` are no longer imported. `applyOps`, `recordMove`, `setCurrentFocus`, etc. remain — demo mode uses `applyOps`.)

- [ ] **Step 2: Add a module-level Scribe serialization chain**

Near the other module state in `js/app.js`:

```js
let scribeChain = Promise.resolve(); // serializes /engine/scribe calls across turns
```

- [ ] **Step 3: Replace `handleUserTurn`'s live branch and `liveTurn`**

Rewrite `handleUserTurn` so the demo branch is unchanged but the live branch runs the two-phase flow:

```js
async function handleUserTurn(text) {
  sending = true;
  addTranscript({ role: "user", content: text });
  renderTranscript();
  refreshSidePanel();
  showTyping(true);

  try {
    if (demoMode || window.__paarMode !== "local") {
      demoMode = true;
      const { reply, ops } = await demoTurn();
      applyOps(ops || []);
      paarSays(reply, ops || []);
      renderTranscript();
      refreshSidePanel();
    } else {
      await liveTurn(text);
    }
  } catch (err) {
    console.error(err);
    paarSays(modelErrorMessage(err), []);
    renderTranscript();
  } finally {
    showTyping(false);
    sending = false;
  }
}
```

Replace `liveTurn` with the two-phase version. Note: the user message was already appended to the local transcript by `handleUserTurn` (via `addTranscript`) for immediate render; the server also appends it, and `mergeInterviewResult` replaces the local transcript with the server's authoritative copy (which includes the user message + paar reply), so there is no duplication.

```js
async function liveTurn(userText) {
  const state = getState();
  resetStreamDraft();
  els.chatStatus.textContent = "Thinking…";

  // Phase 1: interviewer (hot path) — render the reply the moment it returns.
  const result = await callInterview({
    model: state.local?.model,
    message: userText,
    state,
    onDelta: appendStreamDelta,
    onReasoning: appendReasoningDelta
  });
  els.chatStatus.textContent = "";
  mergeInterviewResult(result.stateAfter);
  captureReasoningTrace({ visibleText: result.text, rawText: result.text, opsCount: 0 });
  renderTranscript();
  refreshSidePanel();

  // Phase 2: scribe (background) — serialized so a later turn's scribe never
  // races ahead of an earlier one and forks the graph.
  const exchange = { user: userText, paar: result.text };
  const stateForScribe = getState();
  scribeChain = scribeChain.then(async () => {
    try {
      const scribe = await callScribe({ model: state.local?.model, exchange, state: stateForScribe });
      mergeScribeResult(scribe.stateAfter);
      refreshSidePanel();
      if (scribe.sessionComplete) onSessionComplete();
    } catch (err) {
      console.warn("Scribe phase failed (graph not updated this turn):", err);
    }
  });
}
```

Add a minimal `onSessionComplete` (the redesign will flesh this out; for now, surface it unobtrusively):

```js
function onSessionComplete() {
  if (els.chatStatus) els.chatStatus.textContent = "Session wrapped — artifacts ready.";
}
```

- [ ] **Step 4: Update `paarSays` usage.** In the live flow, the transcript comes from the server merge, not `paarSays`. Leave `paarSays` in place for the demo branch only (it still constructs the json-ops-tagged raw for demo replay). No change to `paarSays` itself.

- [ ] **Step 5: Manual browser verification (required — no automated client tests)**

Start the server (`ANTHROPIC_API_KEY` set), open `http://localhost:3000`, start a session, send a message. Verify:
1. Paar's reply streams in and appears immediately.
2. A beat later, the side panel (nodes count, current focus, recent moves, mini-graph) updates — the Scribe landed.
3. Send several messages quickly in a row; confirm the transcript never loses a turn and the graph keeps filling in (serialization holds).
4. Provider config in Settings persists across the turn (client-only fields preserved).
Document results. If no key, this task is blocked until one is available — flag it.

- [ ] **Step 6: Commit**

```
git add js/app.js
git commit -m "client: live turn uses async two-phase interview+scribe flow" -m "liveTurn calls /engine/interview (render reply immediately), then a serialized /engine/scribe (merge graph when it lands). No client-side op application for live turns — the server is the sole applier. Demo mode unchanged." -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: Remove the client-side live engine (keep demo + rendering)

`js/paar.js`'s `buildSystemPrompt` and `parseOps` are now unused (the live path no longer builds prompts or parses ops client-side). Remove them; keep `DEMO_SCRIPT`. Leave `js/taxonomy.js` and `js/moves.js` (the side panel still uses `trunkById`/`branchById`/`moveById`) and `applyOps`/`storage.js` helpers (demo mode uses them).

**Files:**
- Modify: `js/paar.js` (remove `buildSystemPrompt`, `parseOps`; keep `DEMO_SCRIPT`)

- [ ] **Step 1: Confirm no remaining importers of the removed exports**

Run: `grep -rn "buildSystemPrompt\|parseOps" js/` — after Task 7, the only hits should be the definitions in `js/paar.js`. If `js/app.js` (or any other client file) still imports them, STOP — Task 7 was incomplete; fix the importer first.

- [ ] **Step 2: Remove the two functions from `js/paar.js`**

Delete the `buildSystemPrompt` and `parseOps` exports entirely. Keep `DEMO_SCRIPT` and its export. The file becomes the demo script module.

- [ ] **Step 3: Verify**

Run: `grep -rn "buildSystemPrompt\|parseOps" js/` → no matches.
Run: `npm test` → 62 pass (server tests unaffected).
Manual: reload the app in the browser; confirm both a **live** turn and a **demo** turn (stop the server, reload → demo mode) still work.

- [ ] **Step 4: Commit**

```
git add js/paar.js
git commit -m "client: drop unused client-side prompt builder and ops parser" -m "The live path now runs on the server engine; buildSystemPrompt/parseOps are dead. paar.js is now the demo script module. taxonomy/moves/applyOps stay (demo + side-panel rendering use them)." -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: Migrate the workbench and synth harness onto the split endpoints

**Files:**
- Modify: `workbench.html` (`/engine/turn` → `/engine/interview` + `/engine/scribe`)
- Modify: `scripts/synth-session.mjs` (same)

- [ ] **Step 1: Update `scripts/synth-session.mjs`**

Replace the single `post("/engine/turn", { message: msg, state, debug: true })` call with a two-phase call. Add an SSE-consuming interview helper and a scribe call. Replace the per-turn body inside the `for` loop:

```js
  // interview (consume SSE, collect done payload)
  const done = await postInterview({ message: msg, state, debug: true });
  const spoken = done.text || "";
  // merge interviewer slices into local state
  state = { ...state, transcript: done.stateAfter.transcript,
            session: { ...(state.session || {}), turnCount: done.stateAfter.session.turnCount } };
  // scribe (await it here — the harness is sequential by design)
  const scribe = await post("/engine/scribe", { exchange: { user: msg, paar: spoken }, state, debug: true });
  state = { ...state, graph: scribe.stateAfter.graph, hypotheses: scribe.stateAfter.hypotheses,
            experiments: scribe.stateAfter.experiments, memory: scribe.stateAfter.memory,
            session: { ...state.session, currentFocus: scribe.stateAfter.session.currentFocus,
                       moveHistory: scribe.stateAfter.session.moveHistory } };
  const s = { legacyOps: 0, applied: (scribe.ops || []).length,
              appliedByType: (scribe.ops || []).reduce((a, o) => { a[o.op] = (a[o.op]||0)+1; return a; }, {}),
              parseErrors: [] };
```

Add a `postInterview` helper (SSE) near `post`:

```js
async function postInterview(body) {
  const res = await fetch(BASE + "/engine/interview", {
    method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`/engine/interview -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = await res.text();
  let done = null;
  for (const frame of text.split(/\r?\n\r?\n/)) {
    const ev = frame.match(/^event:\s*(.+)$/m); const da = frame.match(/^data:\s*([\s\S]*)$/m);
    if (ev && da && ev[1].trim() === "done") { try { done = JSON.parse(da[1]); } catch {} }
  }
  if (!done) throw new Error("interview stream had no done event");
  return done;
}
```

(Node 18+ `fetch` buffers fine for the harness; reading the whole body then scanning for the `done` frame is sufficient here.)

- [ ] **Step 2: Update `workbench.html`**

The workbench's `runTurn` posts to `/engine/turn` and renders the run. Change it to call `/engine/interview` then `/engine/scribe`, merge the two `stateAfter` slices into the displayed state, and render. Replace the fetch block in `runTurn`:

```js
    // interview
    const iRes = await fetch("/engine/interview", {
      method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({ model: els.model.value.trim(), maxTokens: Number(els.maxTokens.value), message: els.message.value, state, debug: true })
    });
    const iText = await iRes.text();
    let done = null;
    for (const f of iText.split(/\r?\n\r?\n/)) { const e=f.match(/^event:\s*(.+)$/m), d=f.match(/^data:\s*([\s\S]*)$/m); if (e&&d&&e[1].trim()==="done") { try{done=JSON.parse(d[1]);}catch{} } }
    if (!iRes.ok || !done) throw new Error("interview failed");
    let merged = { ...state, transcript: done.stateAfter.transcript, session: { ...(state.session||{}), turnCount: done.stateAfter.session.turnCount } };
    // scribe
    const sRes = await fetch("/engine/scribe", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: els.model.value.trim(), exchange: { user: els.message.value, paar: done.text }, state: merged, debug: true })
    });
    const scribe = await sRes.json();
    if (!sRes.ok) throw new Error(scribe.error || `HTTP ${sRes.status}`);
    merged = { ...merged, graph: scribe.stateAfter.graph, hypotheses: scribe.stateAfter.hypotheses, experiments: scribe.stateAfter.experiments, memory: scribe.stateAfter.memory, session: { ...merged.session, currentFocus: scribe.stateAfter.session.currentFocus, moveHistory: scribe.stateAfter.session.moveHistory } };
    renderRun({ text: done.text, parse: { spoken: done.text }, appliedOps: scribe.ops, scribe, stateAfter: merged });
    els.state.value = JSON.stringify(merged, null, 2);
    localStorage.setItem("paar.workbench.state", els.state.value);
    els.message.value = "";
    setStatus("Turn complete", "ok");
    await refreshRuns();
```

(If `renderRun` expects exact fields it no longer receives, adapt the call to the fields it reads — the implementer should read `renderRun` and pass what it needs: at minimum the spoken text, the applied ops, and the merged state.)

- [ ] **Step 3: Verify**

Run: `node --check scripts/synth-session.mjs` → no errors.
Manual (server + key): `npm run synth -- curie-marie age30 4` → completes a 4-turn session, prints nodes mapped, no errors. Open `/workbench.html`, run a turn → reply + graph render, state textarea updates.
Run: `npm test` → 62 pass.

- [ ] **Step 4: Commit**

```
git add scripts/synth-session.mjs workbench.html
git commit -m "dev tools: migrate workbench and synth harness to split endpoints" -m "Both now call /engine/interview then /engine/scribe and merge the owned stateAfter slices, mirroring the browser's two-phase flow." -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

> **PHASE 2 CHECKPOINT:** The browser, workbench, and harness all run on the split endpoints; the Scribe is the sole live graph writer; demo mode still works. `/engine/turn` is now unused. 62 tests pass. Recommended: pause for review.

---

## Phase 3 — Remove the legacy path

### Task 10: Remove `/engine/turn`, `mergeOps`, and the json-ops interviewer protocol

Now that nothing calls `/engine/turn`, remove it and the legacy machinery it depended on.

**Files:**
- Modify: `server.js` (remove `handleEngineTurn` + its route)
- Modify: `engine/tick.js` (remove `mergeOps`, `synthesizeNodeId`, `slug`)
- Modify: `engine/prompt.js` (remove the Output protocol / json-ops block from `buildStaticPrefix`)
- Modify: `engine/parse.js` (no longer used by the server; see Step 4)
- Modify: `tests/engine/tick.test.js` (drop `mergeOps` tests)
- Modify: `tests/engine/prompt.test.js` (drop the json-ops assertion if present)

- [ ] **Step 1: Confirm `/engine/turn` is unreferenced**

Run: `grep -rn "engine/turn" js/ workbench.html scripts/ server.js` — after Phase 2 the only hit should be the route + handler in `server.js`. If any client/harness still references it, STOP and fix that first.

- [ ] **Step 2: Remove `handleEngineTurn` and its route from `server.js`**

Delete the `if (req.method === "POST" && url.pathname === "/engine/turn") { return handleEngineTurn(req, res); }` route and the entire `handleEngineTurn` function. Remove now-unused imports if they are no longer referenced anywhere in `server.js`: check `parseOps`, `mergeOps`, `buildTick` (note: `buildTick`/`persistTick` are still used by `handleScribe`; `parseOps` and `mergeOps` are not used elsewhere — remove those two from the requires). Verify with `grep -n "parseOps\|mergeOps\|buildTick\|persistTick" server.js`.

- [ ] **Step 3: Remove `mergeOps` from `engine/tick.js`**

Delete `mergeOps`, `synthesizeNodeId`, and `slug` (they exist only to support the merge). Keep `buildTick` and `persistTick`. Update `module.exports` to `{ buildTick, persistTick }`. Remove the corresponding `mergeOps` tests from `tests/engine/tick.test.js` (keep any `buildTick`/`persistTick` tests).

- [ ] **Step 4: Decide `engine/parse.js`**

After Step 2, `parseOps` is no longer imported by `server.js`. Run `grep -rn "require(\"./parse\")\|require('./parse')\|engine/parse" .` (excluding `js/`). If nothing in the engine/server imports it, delete `engine/parse.js` and `tests/engine/parse.test.js` if such a test file exists. If a test still imports it, remove that test. (The client's `js/paar.js` parseOps was already removed in Task 8 and is unrelated.)

- [ ] **Step 5: Remove the json-ops protocol from the interviewer prompt**

In `engine/prompt.js` `buildStaticPrefix`, delete the entire `Output protocol:` section (the paragraph plus the fenced ```json-ops``` block and the "Valid ops are…" sentence). The interviewer now produces only conversational text. In `tests/engine/prompt.test.js`, remove any assertion that the prefix contains the json-ops / Output protocol text; add an assertion that it does NOT:

```js
test("static prefix no longer instructs a json-ops block", () => {
  assert.doesNotMatch(buildStaticPrefix(), /json-ops/);
  assert.doesNotMatch(buildStaticPrefix(), /Output protocol/);
});
```

- [ ] **Step 6: Run the full suite**

Run: `npm test` → all pass, `fail 0`. Fix any test that referenced removed functions (they should have been removed in the steps above).
Run: `node --check server.js engine/tick.js engine/prompt.js`.

- [ ] **Step 7: Manual regression (server + key)**

Restart the server. Run `npm run synth -- curie-marie age30 6`. Confirm: a full session completes, nodes are mapped, moves/focus appear (from `note_turn`), and a wrap turn eventually sets `sessionComplete`. Open the browser, run a live session, confirm reply + async graph fill-in still work. If no key, document as deferred.

- [ ] **Step 8: Commit**

```
git add server.js engine/tick.js engine/prompt.js engine/parse.js tests/
git commit -m "engine: remove legacy json-ops path (/engine/turn, mergeOps, Output protocol)" -m "The Scribe is the sole graph writer via /engine/scribe; the interviewer prompt is pure voice. Deletes handleEngineTurn, mergeOps/synthesizeNodeId/slug, the json-ops protocol block, and the now-unused parseOps." -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 11: Make the Scribe mandatory (remove `PAAR_SCRIBE_ENABLED`)

The Scribe is no longer optional — `/engine/scribe` always runs it. Remove the dead flag.

**Files:**
- Modify: `server.js`

- [ ] **Step 1: Remove the flag**

Run `grep -n "SCRIBE_ENABLED" server.js`. After Task 10 removed `handleEngineTurn` (the only gate that used it), the `const SCRIBE_ENABLED = ...` line should be the only remaining reference. Delete that line. Confirm with `grep -n "SCRIBE_ENABLED" server.js` → no matches.

- [ ] **Step 2: Verify**

Run: `node --check server.js`; `npm test` → 62 pass (or current count after Task 10's test removals — `fail 0` is the requirement).

- [ ] **Step 3: Commit**

```
git add server.js
git commit -m "server: drop PAAR_SCRIBE_ENABLED (Scribe is now mandatory)" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 12: README + docs true-up

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update the endpoint list and engine description**

In `README.md`, update the "The local server exposes" list: remove `POST /engine/turn`; add `POST /engine/interview` and `POST /engine/scribe`. Update the Scribe (experimental) section: it is no longer experimental or flag-gated — the Scribe is the graph writer, run async after each interviewer turn via `/engine/scribe`; remove the `PAAR_SCRIBE_ENABLED=1` instruction. Add a one-line note that the browser runs on the server engine (interview + scribe) and that demo mode (no server) runs a scripted client-side script. Keep the caching/persistence paragraphs from Phase 3A.

- [ ] **Step 2: Verify claims**

`grep -n "engine/turn\|SCRIBE_ENABLED" README.md` → no matches. `grep -n "engine/interview\|engine/scribe" README.md` → present.

- [ ] **Step 3: Commit**

```
git add README.md
git commit -m "README: document the split interview/scribe endpoints; Scribe no longer experimental" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 13: Final verification + acceptance

**Files:** none (verification; fixes get their own commits).

- [ ] **Step 1: Full suite** — `npm test` → `fail 0`.

- [ ] **Step 2: Grep gates**
  - `grep -rn "engine/turn" .` (excluding `.git`, `docs/`, `.paar-*`) → no live references.
  - `grep -rn "json-ops" engine/ server.js js/` → none in engine/server; `js/` should also be clean after Task 8 (demo ops are objects, not json-ops text).
  - `grep -rn "mergeOps\|SCRIBE_ENABLED\|buildSystemPrompt" engine/ server.js js/` → none.

- [ ] **Step 3: End-to-end acceptance (server + key; document deferral if none)**
  - Live browser session: reply renders immediately; graph fills in a beat later; rapid consecutive turns never drop transcript entries; provider config persists.
  - Demo mode (server stopped): scripted session still works.
  - `npm run synth -- curie-marie age30 8`: completes; `cachedInputTokens` rises after turn 1; moves/focus recorded; a wrap turn sets `sessionComplete`.

- [ ] **Step 4: Report** with `git log --oneline main..HEAD` and a summary of the live acceptance results (or documented deferral).

---

## Self-review notes (for the executor)

- **Spec coverage:** §3.0 unify-on-server (Tasks 6–9), §3.1 endpoints (Tasks 2–3), §3.2 disjoint slices (Tasks 5–7 merge contract), §3.3 client orchestration + serialization (Task 7), §3.4 note_turn move/focus/session-end (Task 1), §6 removals (Tasks 8, 10, 11), §3.6 persistence (already in Phase 3A; endpoints reuse the `persist` gate). Incremental transcript-prefix caching (§4.2 optional) remains deferred — not in scope here.
- **Client testing reality:** the repo has no browser-JS test harness, so Tasks 5–9 rely on manual browser checks + the synth harness exercising the endpoints. The server endpoints (Tasks 1–3) are unit-tested. Do not invent a client test framework; verify manually as specified.
- **Known follow-ups (out of scope):** the `onSessionComplete` UI is a stub for the redesign; streaming-reasoning UI on the interview stream is wired but the redesign owns its presentation; `cacheWriteTokens` remains Anthropic-only.
