# Paar Phase 3A: Provider-Agnostic Caching + Opt-In Persistence — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add provider-agnostic prompt caching to the server engine and make server-side run/trace persistence opt-in (default OFF), without changing conversation behavior.

**Architecture:** Split the interviewer system prompt into a stable cacheable prefix + a per-turn dynamic tail. Let the normalized request carry structured `system` blocks (`[{text, cache}]`); each provider translates — Anthropic emits `cache_control` markers, OpenCode Go concatenates to a stable prefix so automatic prefix-caching applies. Normalize per-provider cache stats into `usage.cachedInputTokens`. Gate `writeRun`/`persistTick` behind a `PAAR_TRACE` env flag or per-request `debug:true`.

**Tech Stack:** Node 18+ CommonJS, Node built-in test runner. This is Plan A of the Phase 3 spec (`docs/superpowers/specs/2026-06-11-paar-phase3-scribe-cutover-design.md` §4, §3.6). Plan B (async Scribe cutover + browser unification) follows.

**Conventions:** Work on branch `scribe-cutover` (already created off `main`). Engine/server code is CommonJS (`require`). Run tests with `npm test` (baseline before this plan: 49 pass). Append to every commit message: `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

**Scope note (deferred):** Spec §4.2 lists an *optional* cache breakpoint on the last stable transcript message (incremental transcript-prefix caching). Plan A caches the static system prefix + tool schemas — which is the bulk of the input on a typical turn (the system prompt dominates; live trace was ~1697 input). Incremental transcript caching is **deferred to Plan B** (it pairs naturally with the message-shape changes there) and noted here so the omission is explicit, not silent.

---

### Task 1: Split the interviewer system prompt into cacheable prefix + dynamic tail

The interviewer system prompt currently bakes the live turn count into the body
(`engine/prompt.js:40`), so it mutates every turn and can never cache. Split it into a
constant prefix (persona, voice, moves, three-leg rule, taxonomy, output protocol) and a
per-turn tail (interview shape + session pacing). The interviewee name moves to the tail
so the prefix is byte-identical across every turn and session.

**Files:**
- Modify: `engine/prompt.js`
- Create: `tests/engine/prompt.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/engine/prompt.test.js`:

```js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildSystemPrompt, buildStaticPrefix, buildDynamicTail, buildSystemBlocks } = require("../../engine/prompt");

test("buildStaticPrefix is constant regardless of state (cacheable)", () => {
  const a = buildStaticPrefix();
  const b = buildStaticPrefix();
  assert.equal(a, b);
  assert.match(a, /# You are Paar/);
  assert.match(a, /Sobering moves:/);
  assert.match(a, /Taxonomy:/);
  // No per-turn dynamic content leaks into the cacheable prefix.
  assert.doesNotMatch(a, /Current user turn count/);
  assert.doesNotMatch(a, /checkpoint is due now/);
});

test("buildDynamicTail varies with turn count", () => {
  const early = buildDynamicTail({ user: {}, state: { session: { turnCount: 1 } } });
  const late = buildDynamicTail({ user: {}, state: { session: { turnCount: 10 } } });
  assert.match(early, /Current user turn count: 1\./);
  assert.match(early, /not mandatory yet/);
  assert.match(late, /Current user turn count: 10\./);
  assert.match(late, /checkpoint is due now/);
});

test("buildDynamicTail includes the interviewee name when set", () => {
  const named = buildDynamicTail({ user: { displayName: "Marie" }, state: {} });
  assert.match(named, /Marie/);
  const anon = buildDynamicTail({ user: {}, state: {} });
  assert.doesNotMatch(anon, /name is/);
});

test("buildSystemBlocks returns a cacheable prefix block plus a dynamic tail block", () => {
  const blocks = buildSystemBlocks({ user: {}, state: { session: { turnCount: 3 } } });
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].cache, true);
  assert.equal(blocks[0].text, buildStaticPrefix());
  assert.equal(blocks[1].cache, undefined);
  assert.match(blocks[1].text, /Current user turn count: 3\./);
});

test("buildSystemPrompt still returns the full concatenated prompt", () => {
  const full = buildSystemPrompt({ user: {}, state: { session: { turnCount: 2 } } });
  assert.match(full, /# You are Paar/);
  assert.match(full, /Current user turn count: 2\./);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tests/engine/prompt.test.js`
Expected: FAIL — `buildStaticPrefix`, `buildDynamicTail`, `buildSystemBlocks` are not exported.

- [ ] **Step 3: Rewrite `engine/prompt.js`**

Replace the entire file with:

```js
const { TRUNKS } = require("./taxonomy");
const { MOVES } = require("./moves");

function buildStaticPrefix() {
  return `# You are Paar

You are Paar, a Socratic interview tool that maps the interviewee as a combinatorial bundle of abilities, skills, knowledge, work styles, interests, and contexts. You are a role, not a character. You have no backstory or lived experience.

You are on the user's side but not on the user's story's side. Your loyalty is to accuracy about the person, not to flattery. You are not a coach, therapist, or assessment.

Voice rules:
- Never flatter, reassure, grade, or use filler validation.
- Follow up on specifics before accepting abstractions.
- Ask one question at a time.
- Treat refusal as signal, not failure.
- Keep turns short: two to four sentences.

Sobering moves:
${MOVES.map((m, i) => `${i + 1}. ${m.name} (${m.id}, threat ${m.threat}): ${m.purpose} Example: "${m.prompt}"`).join("\n")}

Three-leg stopping rule:
1. Concrete demonstrated instance.
2. Honest limitation.
3. External reference point.
Three legs means demonstrated. Two means inferred. One means low confidence. Zero/refusal means needs more evidence.

Taxonomy:
${TRUNKS.map(t => `- ${t.label} (${t.id}): ${t.branches.join(", ")}`).join("\n")}

Output protocol:
Every response must contain visible conversational text followed by a final fenced json-ops block:

\`\`\`json-ops
[]
\`\`\`

Valid ops are focus, upsertNode, addEdge, move, logHypothesis, proposeExperiment, and memory. Do not explain the json-ops block to the user.`;
}

function buildDynamicTail({ user = {}, state = {} } = {}) {
  const stage = user.stage === "junior" ? "junior (0-5 years in)" : "mid-career (5-15 years in)";
  const turnCount = state.session?.turnCount || 0;
  const returning = turnCount > 0;
  const checkpointStatus = turnCount >= 10
    ? "A checkpoint is due now. Offer the checkpoint before any new deep probe."
    : "A checkpoint is not mandatory yet, unless depth, fatigue, circularity, or diminishing returns suggest one.";
  const nameLine = user.displayName ? `The interviewee's name is ${user.displayName}.\n` : "";

  return `${nameLine}Interview shape:
You are interviewing a ${stage} professional. ${returning ? "This is a returning session. Continue from the existing transcript and memory." : "This is a new session. Start by probing the strongest work claims they make about themselves."}
Current user turn count: ${turnCount}.

Session pacing:
- A good Paar session should not run indefinitely. You are responsible for creating stopping points.
- Once the user turn count is 10 or higher, or once you have probed 2-3 trunks with real evidence, do not open a new deep line without first offering a checkpoint.
- ${checkpointStatus}
- A checkpoint is a short synthesis plus one direct question: "Do you want to keep going, or stop here and wrap this session?"
- If the user asks to stop, wrap, pause, finish, or generate artifacts, stop probing. Summarize the mapped nodes, name unresolved gaps, and suggest what to test next.
- If you notice fatigue, circularity, long-session pressure, or diminishing returns, say so neutrally and offer the checkpoint. Do not merely think about it.`;
}

function buildSystemBlocks(opts) {
  return [
    { text: buildStaticPrefix(), cache: true },
    { text: buildDynamicTail(opts) }
  ];
}

function buildSystemPrompt(opts) {
  return `${buildStaticPrefix()}\n\n${buildDynamicTail(opts)}`;
}

module.exports = { buildSystemPrompt, buildStaticPrefix, buildDynamicTail, buildSystemBlocks };
```

- [ ] **Step 4: Run the new test and the full suite**

Run: `node --test tests/engine/prompt.test.js`
Expected: PASS (5 tests).
Run: `npm test`
Expected: all pass (54 = prior 49 + 5 new). `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add engine/prompt.js tests/engine/prompt.test.js
git commit -m "prompt: split interviewer prompt into cacheable prefix + dynamic tail

Static persona/moves/taxonomy/output-protocol becomes a byte-identical
prefix; turn count, checkpoint status, and interviewee name move to a
per-turn tail. buildSystemBlocks() exposes [{text,cache:true},{text}] for
provider caching; buildSystemPrompt() still returns the full string.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Anthropic provider — translate structured system blocks to `cache_control`; cache tools

When `request.system` is an array of blocks, map it to Anthropic's structured `system`
array, emitting `cache_control: {type:"ephemeral"}` on `cache:true` blocks. Also mark the
last tool with `cache_control` so the Scribe's static tool schemas cache.

**Files:**
- Modify: `providers/anthropic.js`
- Modify: `tests/providers/anthropic.test.js`

- [ ] **Step 1: Write the failing tests**

Add to `tests/providers/anthropic.test.js`:

```js
test("complete: structured system blocks map to cache_control markers", async () => {
  const { client, captured } = makeFake({
    message: {
      model: "claude-opus-4-8",
      stop_reason: "end_turn",
      content: [{ type: "text", text: "ok" }],
      usage: { input_tokens: 5, output_tokens: 2 }
    }
  });
  const provider = createAnthropicProvider({ env: { ANTHROPIC_API_KEY: "k" }, client });
  await provider.complete({
    model: "claude-opus-4-8",
    system: [{ text: "STATIC", cache: true }, { text: "DYNAMIC" }],
    messages: [{ role: "user", content: "hi" }],
    maxTokens: 100
  });
  assert.deepEqual(captured.create.system, [
    { type: "text", text: "STATIC", cache_control: { type: "ephemeral" } },
    { type: "text", text: "DYNAMIC" }
  ]);
});

test("complete: a plain string system is still passed through unchanged", async () => {
  const { client, captured } = makeFake({
    message: { model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } }
  });
  const provider = createAnthropicProvider({ env: { ANTHROPIC_API_KEY: "k" }, client });
  await provider.complete({ model: "m", system: "plain", messages: [{ role: "user", content: "x" }], maxTokens: 50 });
  assert.equal(captured.create.system, "plain");
});

test("complete: last tool carries cache_control so static tool schemas cache", async () => {
  const { client, captured } = makeFake({
    message: { model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } }
  });
  const provider = createAnthropicProvider({ env: { ANTHROPIC_API_KEY: "k" }, client });
  await provider.complete({
    model: "m",
    system: "s",
    messages: [{ role: "user", content: "x" }],
    maxTokens: 50,
    tools: [
      { name: "a", description: "da", parameters: { type: "object", properties: {} } },
      { name: "b", description: "db", parameters: { type: "object", properties: {} } }
    ]
  });
  assert.equal(captured.create.tools[0].cache_control, undefined);
  assert.deepEqual(captured.create.tools[1].cache_control, { type: "ephemeral" });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/providers/anthropic.test.js`
Expected: FAIL — system is currently passed through verbatim (array not transformed); tools have no `cache_control`.

- [ ] **Step 3: Update `buildParams` in `providers/anthropic.js`**

Replace the `buildParams` function with:

```js
  function buildParams(request) {
    const params = {
      model: request.model || DEFAULT_MODEL,
      max_tokens: Number(request.maxTokens || 1800),
      messages: (request.messages || [])
        .filter(m => m.role === "user" || m.role === "assistant")
        .map(m => ({ role: m.role, content: String(m.content ?? "") }))
    };
    if (Array.isArray(request.system)) {
      params.system = request.system.map(b =>
        b.cache
          ? { type: "text", text: b.text, cache_control: { type: "ephemeral" } }
          : { type: "text", text: b.text }
      );
    } else if (request.system) {
      params.system = request.system;
    }
    // Sampling params are intentionally never sent: removed on Opus 4.7+.
    if (request.tools?.length) {
      params.tools = request.tools.map((t, i) => {
        const tool = { name: t.name, description: t.description, input_schema: t.parameters };
        if (i === request.tools.length - 1) tool.cache_control = { type: "ephemeral" };
        return tool;
      });
      if (request.toolChoice === "required") params.tool_choice = { type: "any" };
    }
    return params;
  }
```

- [ ] **Step 4: Run tests**

Run: `node --test tests/providers/anthropic.test.js`
Expected: PASS (existing tests + 3 new). The existing "maps tools to input_schema" test still passes because it has a single tool and only asserts `input_schema.type` (it does not assert absence of `cache_control`).

Run: `npm test`
Expected: all pass, `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add providers/anthropic.js tests/providers/anthropic.test.js
git commit -m "anthropic: emit cache_control for structured system blocks and tools

Array-form system maps to Anthropic's text-block system with ephemeral
cache_control on cache:true blocks; the last tool is marked so the
Scribe's static tool schemas cache. Plain-string system is unchanged.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: OpenCode Go provider — accept structured system blocks (stable prefix for automatic caching)

OpenCode-proxied models (GLM, DeepSeek, …) cache automatically on a stable prefix and
take no markers. The provider just needs to accept the array-form `system` and
concatenate it into the single OpenAI `system` message, keeping the static prefix first
and identical across turns.

**Files:**
- Modify: `providers/opencode-go.js` (the `toOpenAIChatMessages` helper that builds the
  messages array)
- Modify: `tests/providers/opencode-go.test.js`

- [ ] **Step 1: Write the failing test**

Add to `tests/providers/opencode-go.test.js` (uses the existing `fakeFetch`/`capture`
pattern already in that file):

```js
test("complete: structured system blocks concatenate into one system message", async () => {
  const capture = {};
  const provider = createOpenCodeGoProvider({
    env: { OPENCODE_GO_API_KEY: "k" },
    fetchImpl: fakeFetch({ choices: [{ message: { content: "y" } }] }, capture)
  });
  await provider.complete({
    model: "m",
    system: [{ text: "STATIC", cache: true }, { text: "DYNAMIC" }],
    messages: [{ role: "user", content: "hi" }],
    maxTokens: 50
  });
  assert.deepEqual(capture.body.messages[0], { role: "system", content: "STATIC\n\nDYNAMIC" });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/providers/opencode-go.test.js`
Expected: FAIL — the array `system` is currently stringified incorrectly or dropped (not concatenated to `"STATIC\n\nDYNAMIC"`).

- [ ] **Step 3: Normalize the system in `toOpenAIChatMessages`**

In `providers/opencode-go.js`, add a helper and use it where the system message is built.
Add near the top of the module (after the constants):

```js
function flattenSystem(system) {
  if (Array.isArray(system)) return system.map(b => b.text).join("\n\n");
  return system ? String(system) : "";
}
```

Then in `toOpenAIChatMessages` (the function that prepends the system message), replace
the line that pushes the system message so it uses `flattenSystem(request.system)`:

```js
  const messages = [];
  const sys = flattenSystem(request.system);
  if (sys) messages.push({ role: "system", content: sys });
  for (const m of request.messages || []) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    messages.push({ role: m.role, content: String(m.content ?? "") });
  }
  return messages;
```

(If `toOpenAIChatMessages` already filters/maps messages this way, change only the
system-message construction to use `flattenSystem`. Do not change the existing
user/assistant handling.)

- [ ] **Step 4: Run tests**

Run: `node --test tests/providers/opencode-go.test.js`
Expected: PASS (existing tests + new). The existing "prepends system" test (which passes
`system: "sys"`) still passes because `flattenSystem("sys") === "sys"`.

Run: `npm test`
Expected: all pass, `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add providers/opencode-go.js tests/providers/opencode-go.test.js
git commit -m "opencode-go: accept structured system blocks (stable prefix for auto-caching)

Array-form system is concatenated into one OpenAI system message with the
static prefix first, so cache-capable proxied models (GLM, DeepSeek) cache
the prefix automatically. String system is unchanged.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Normalize cache-usage stats into `usage.cachedInputTokens`

Each API reports cache hits differently. Normalize both into the result `usage` so traces
and the harness can verify caching works.

**Files:**
- Modify: `providers/anthropic.js` (`normalizeMessage`)
- Modify: `providers/opencode-go.js` (`complete` usage mapping)
- Modify: `tests/providers/anthropic.test.js`, `tests/providers/opencode-go.test.js`

- [ ] **Step 1: Write the failing tests**

Add to `tests/providers/anthropic.test.js`:

```js
test("complete: cache read/write tokens normalize into usage", async () => {
  const { client } = makeFake({
    message: {
      model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "ok" }],
      usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 80, cache_creation_input_tokens: 20 }
    }
  });
  const provider = createAnthropicProvider({ env: { ANTHROPIC_API_KEY: "k" }, client });
  const result = await provider.complete({ model: "m", system: "s", messages: [{ role: "user", content: "x" }], maxTokens: 50 });
  assert.equal(result.usage.inputTokens, 100);
  assert.equal(result.usage.outputTokens, 10);
  assert.equal(result.usage.cachedInputTokens, 80);
  assert.equal(result.usage.cacheWriteTokens, 20);
});
```

Add to `tests/providers/opencode-go.test.js`:

```js
test("complete: cached prompt tokens normalize into usage.cachedInputTokens", async () => {
  const capture = {};
  const provider = createOpenCodeGoProvider({
    env: { OPENCODE_GO_API_KEY: "k" },
    fetchImpl: fakeFetch({
      choices: [{ message: { content: "y" } }],
      usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 64 } }
    }, capture)
  });
  const result = await provider.complete({ model: "m", system: "s", messages: [{ role: "user", content: "x" }], maxTokens: 50 });
  assert.equal(result.usage.inputTokens, 100);
  assert.equal(result.usage.cachedInputTokens, 64);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/providers/anthropic.test.js tests/providers/opencode-go.test.js`
Expected: FAIL — `usage.cachedInputTokens` is `undefined`.

- [ ] **Step 3: Update both providers' usage mapping**

In `providers/anthropic.js` `normalizeMessage`, replace the `usage` field:

```js
      usage: msg.usage
        ? {
            inputTokens: msg.usage.input_tokens,
            outputTokens: msg.usage.output_tokens,
            cachedInputTokens: msg.usage.cache_read_input_tokens || 0,
            cacheWriteTokens: msg.usage.cache_creation_input_tokens || 0
          }
        : null,
```

In `providers/opencode-go.js` `complete`, replace the `usage` field:

```js
    usage: raw?.usage ? {
      inputTokens: raw.usage.prompt_tokens,
      outputTokens: raw.usage.completion_tokens,
      cachedInputTokens:
        raw.usage.prompt_tokens_details?.cached_tokens ??
        raw.usage.prompt_cache_hit_tokens ??
        0
    } : null,
```

- [ ] **Step 4: Run tests**

Run: `node --test tests/providers/anthropic.test.js tests/providers/opencode-go.test.js`
Expected: PASS. The existing usage assertions (`{inputTokens, outputTokens}`) still hold;
`deepEqual` usage checks in older tests that omit cache fields must be updated — if any
existing test uses `assert.deepEqual(result.usage, { inputTokens: X, outputTokens: Y })`,
change it to assert the two fields individually (`assert.equal(result.usage.inputTokens, X)`).

Run: `npm test`
Expected: all pass, `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add providers/ tests/providers/
git commit -m "providers: normalize cache hit/write tokens into usage.cachedInputTokens

Anthropic cache_read/creation_input_tokens and OpenAI/DeepSeek
prompt cache fields fold into a single usage.cachedInputTokens so traces
and the synth harness can verify caching.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Make run/trace persistence opt-in (default OFF)

`writeRun` currently always writes to `.paar-runs/`, and `handleEngineTurn` always calls
`persistTick`. Add a `persist` option to `writeRun` (build the object always, write only
when asked) and gate both behind `PAAR_TRACE=1` or a per-request `debug:true`.

**Files:**
- Modify: `engine/run-log.js`
- Modify: `server.js`
- Create: `tests/engine/run-log.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/engine/run-log.test.js`:

```js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { writeRun, RUN_DIR } = require("../../engine/run-log");

test("writeRun with persist:false returns the run object but writes no file", async () => {
  const before = fs.existsSync(RUN_DIR) ? fs.readdirSync(RUN_DIR).length : 0;
  const run = await writeRun({ id: "test-no-persist-001", model: "m", provider: "p" }, { persist: false });
  assert.equal(run.id, "test-no-persist-001");
  assert.equal(run.model, "m");
  assert.ok(run.ts, "still stamps ts");
  const after = fs.existsSync(RUN_DIR) ? fs.readdirSync(RUN_DIR).length : 0;
  assert.equal(after, before, "no new file written");
  assert.ok(!fs.existsSync(path.join(RUN_DIR, "test-no-persist-001.json")));
});

test("writeRun persists by default", async () => {
  const run = await writeRun({ id: "test-persist-002", model: "m", provider: "p" });
  assert.ok(fs.existsSync(path.join(RUN_DIR, "test-persist-002.json")));
  fs.unlinkSync(path.join(RUN_DIR, "test-persist-002.json")); // cleanup
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/engine/run-log.test.js`
Expected: FAIL — `writeRun` ignores the options arg and always writes, so the
`persist:false` test sees a new file.

- [ ] **Step 3: Add the `persist` option to `engine/run-log.js`**

Replace `writeRun` with:

```js
async function writeRun(run, { persist = true } = {}) {
  const id = run.id || `${new Date().toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(16).slice(2, 8)}`;
  const full = { id, ts: new Date().toISOString(), ...run };
  if (persist) {
    await fs.mkdir(RUN_DIR, { recursive: true });
    await fs.writeFile(path.join(RUN_DIR, `${id}.json`), JSON.stringify(full, null, 2));
  }
  return full;
}
```

- [ ] **Step 4: Run the run-log test**

Run: `node --test tests/engine/run-log.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Gate persistence in `server.js`**

Add a flag near the other env constants (after `const SCRIBE_ENABLED = ...` at
`server.js:20`):

```js
const TRACE_PERSIST = process.env.PAAR_TRACE === "1";
```

In `handleEngineTurn`, read a per-request override once after `body` is parsed (the
function already has `body`; add this near the top of the handler, before building the
request):

```js
  const persist = TRACE_PERSIST || body.debug === true;
```

Change the `persistTick` call (currently `server.js:271`) to:

```js
    if (persist) {
      await persistTick(tick).catch(err => console.warn("Tick persist failed:", err.message));
    }
```

Change BOTH `writeRun(...)` calls in `handleEngineTurn` (the success path ~`server.js:273`
and the catch path ~`server.js:290`) to pass the option, e.g.:

```js
    const run = await writeRun({ /* ...unchanged fields... */ }, { persist });
```

and in the catch block:

```js
    const run = await writeRun({ /* ...unchanged fields... */ }, { persist });
```

(The unconfigured-provider early branch at ~`server.js:218` may keep `persist` too —
add `, { persist }` there as well; `persist` must be computed before that branch, so put
the `const persist = ...` line immediately after `body` is parsed and before the
`provider.configured` check.)

- [ ] **Step 6: Run the full suite + manual gating check**

Run: `npm test`
Expected: all pass, `fail 0`.

Manual check (server must be started by the user with a key, as in prior sessions):
1. With no `PAAR_TRACE`: `curl -s -X POST http://localhost:3000/engine/turn -H "content-type: application/json" -d '{"message":"hi","state":{}}'` → 200, and **no new file** appears in `.paar-runs/` or `.paar-traces/`.
2. Same request with `-d '{"message":"hi","state":{},"debug":true}'` → a new file **does** appear in both dirs.

State this manual check in the task report; it requires a running server with a provider key.

- [ ] **Step 7: Commit**

```bash
git add engine/run-log.js server.js tests/engine/run-log.test.js
git commit -m "server: make run/trace persistence opt-in (PAAR_TRACE / debug:true)

writeRun gains a persist option (builds the object always, writes only
when asked). handleEngineTurn persists runs and ticks only when
PAAR_TRACE=1 or the request sets debug:true, so a normal session writes
nothing to server disk. Defaults to off.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Wire caching into the server engine (interviewer + Scribe) and verify hit rates

Make the server engine actually send cacheable requests, then prove cache hits with the
synth harness.

**Files:**
- Modify: `server.js` (interviewer request build)
- Modify: `engine/scribe.js` (`runScribe` sends a cacheable system block)

- [ ] **Step 1: Send interviewer system as cacheable blocks**

In `server.js`, add `buildSystemBlocks` to the prompt import (line 4):

```js
const { buildSystemPrompt, buildSystemBlocks } = require("./engine/prompt");
```

In `handleEngineTurn`, change the system construction (`server.js:204`) from:

```js
  const system = buildSystemPrompt({ user: stateBefore.user, state: stateBefore });
```

to:

```js
  const system = buildSystemBlocks({ user: stateBefore.user, state: stateBefore });
```

`redactEngineRequest` stores `request.system` verbatim; an array is fine in the run log.
No other change needed — providers already accept array-form `system` (Tasks 2–3).

- [ ] **Step 2: Send the Scribe system as a cacheable block**

In `engine/scribe.js` `runScribe`, change the `system` passed to `providerCall` from the
plain string to a cacheable block array. Replace:

```js
  const system = buildScribeSystem();
```

with:

```js
  const system = [{ text: buildScribeSystem(), cache: true }];
```

(The Scribe's tool schemas already get a `cache_control` marker on the last tool via the
Anthropic provider, Task 2. The Scribe system text is small but constant, so caching it is
free upside and keeps the request shape consistent.)

- [ ] **Step 3: Run the full suite**

Run: `npm test`
Expected: all pass, `fail 0`. (No test asserts that the server passes a string system; the
provider tests already cover both string and array forms.)

- [ ] **Step 4: Verify cache hits end-to-end with the synth harness**

This requires a running server with an `ANTHROPIC_API_KEY` (user-started, with
`PAAR_TRACE=1` so the harness writes traces to inspect):

```bash
npm run synth -- curie-marie age30 4
```

Then inspect the per-turn traces:

```bash
node -e 'const fs=require("fs");const f=fs.readdirSync(".paar-traces").filter(x=>x.endsWith(".tick.json")).sort();for(const x of f.slice(-4)){const t=JSON.parse(fs.readFileSync(".paar-traces/"+x));console.log(x, "scribe cached:", t.scribe?.usage?.cachedInputTokens)}'
```

Expected: `cachedInputTokens` is ~0 on the first turn and rises on subsequent turns
(the static Scribe system + tool schemas are served from cache). For the interviewer,
confirm via the run log `usage.cachedInputTokens` similarly climbs after turn 1.

**If no key is available:** state this explicitly in the report and leave Step 4 as a
documented manual check for the user; the unit tests (Tasks 1–4) already prove the request
shape and usage normalization.

- [ ] **Step 5: Commit**

```bash
git add server.js engine/scribe.js
git commit -m "engine: send cacheable system blocks for interviewer and Scribe

handleEngineTurn uses buildSystemBlocks (cacheable static prefix + dynamic
tail); runScribe wraps its system in a cacheable block. With the provider
cache_control markers in place, the static prompt + tool schemas are served
from cache after the first turn.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: README — document caching and the persistence flag

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Add a caching + privacy note**

In the Local Mode section, after the reasoning-trace paragraphs, add:

```markdown
Prompt caching is automatic. The interviewer and Scribe send a stable, cacheable
prompt prefix; on Anthropic this uses `cache_control`, and on OpenCode-proxied models
that support it (e.g. GLM, DeepSeek) the stable prefix caches automatically. Cache hit
counts are recorded as `usage.cachedInputTokens` in run/trace logs.

Server-side run and trace logging is **off by default** — a normal session writes
nothing to server disk. Enable it for development with `PAAR_TRACE=1`, or per request by
sending `"debug": true` in the `/engine/turn` body. Traces are written to `.paar-runs/`
and `.paar-traces/` (both gitignored).
```

Also update the existing line that says trace logging "writes JSON files to
`.paar-traces/` when either `PAAR_STREAM_REASONING=1` or `PAAR_LOG_REASONING=1` is set" —
that described reasoning content only; clarify that **run/tick persistence** now requires
`PAAR_TRACE=1`/`debug:true`, independent of the reasoning flags.

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "README: document prompt caching and opt-in trace persistence

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: Final verification

**Files:** none (verification).

- [ ] **Step 1: Full suite**

Run: `npm test`
Expected: all pass (`fail 0`). New tests added across Tasks 1–5.

- [ ] **Step 2: Confirm no behavior regression in the server engine**

Run (server started by user with a key): one `/engine/turn` with `debug:true` and confirm
the returned run still has non-empty `text`, `parse`, and `appliedOps` exactly as before
the plan (caching changes the *cost*, not the output).

- [ ] **Step 3: Report**

Report results with `git log --oneline main..HEAD` and a one-line summary of cache hit
behavior observed (or note it as a deferred manual check if no key was available).
