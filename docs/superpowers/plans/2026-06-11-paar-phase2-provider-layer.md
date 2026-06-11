# Paar Phase 2: Provider Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace hardcoded OpenCode Go plumbing with a `providers/` abstraction (Anthropic via official SDK + OpenCode Go), with per-agent-role model resolution and a frozen browser contract.

**Architecture:** New `providers/` directory: `index.js` (selection + model resolution), `anthropic.js` (official SDK), `opencode-go.js` (extracted from server.js). Providers implement `complete(request)` / `stream(request, sink)` over normalized requests/results; tool calls come back pre-parsed as `{name, args}`. `server.js` shrinks to routing + SSE encoding. The Scribe's neutral tool schemas get translated per provider.

**Tech Stack:** Node 18+ CommonJS, `@anthropic-ai/sdk` (first npm dependency), Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-06-11-paar-phase2-provider-layer-design.md`

**Conventions:** All work on branch `phase2-provider-layer` off `main`. Engine/server code is CommonJS (`require`). Tests live in `tests/` mirrored by area; run with `npm test` (expects all pass; baseline before this plan is 34 tests). Append to every commit message: `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`.

---

### Task 1: Branch + install the Anthropic SDK

**Files:**
- Modify: `package.json`, `package-lock.json` (via npm)

- [ ] **Step 1: Create the branch**

```bash
git checkout -b phase2-provider-layer main
```

- [ ] **Step 2: Install the SDK**

Run: `npm install @anthropic-ai/sdk`
Expected: `package.json` gains a `dependencies` block with `@anthropic-ai/sdk`; lockfile updates; no vulnerabilities.

- [ ] **Step 3: Sanity-check it loads under CommonJS**

Run: `node -e "const A = require('@anthropic-ai/sdk'); console.log(typeof A)"`
Expected: `function`

- [ ] **Step 4: Run existing tests (must still pass)**

Run: `npm test`
Expected: `pass 34, fail 0`

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json
git commit -m "Add @anthropic-ai/sdk dependency"
```

---

### Task 2: Neutral tool shape in `engine/schemas.js`

The Scribe tool schemas are currently wrapped in OpenAI's `{type:"function", function:{...}}` envelope. Make them provider-neutral: `{name, description, parameters}`. Providers add their own envelopes (Task 4/5).

**Files:**
- Modify: `engine/schemas.js`
- Test: `tests/engine/schemas.test.js`

- [ ] **Step 1: Update the tests to the neutral shape**

In `tests/engine/schemas.test.js`, replace every `t.function.name` with `t.name` and every `<tool>.function.parameters` with `<tool>.parameters`. Concretely, the changed lines become:

```js
// test "buildScribeTools returns the five tools with correct names"
const names = tools.map(t => t.name).sort();

// in each remaining test, the find + property access pattern becomes:
const upsert = tools.find(t => t.name === "upsert_node");
assert.deepEqual(upsert.parameters.required.sort(), ["branch", "evidence", "label", "trunk"]);
const evItem = upsert.parameters.properties.evidence.items;
// ... and analogously:
const edge = tools.find(t => t.name === "add_edge");
assert.deepEqual(edge.parameters.properties.kind.enum.sort(), ["cross_trunk", "same_trunk"]);
const hyp = tools.find(t => t.name === "log_hypothesis");
assert.deepEqual(hyp.parameters.properties.type.enum.sort(), ["avoidance", "contradiction", "suspicion", "tension"]);
const exp = tools.find(t => t.name === "propose_experiment");
assert.deepEqual(exp.parameters.required.sort(), ["target_node_id", "text", "time_horizon"]);
assert.deepEqual(exp.parameters.properties.time_horizon.enum.sort(), ["this-month", "this-quarter", "this-week"]);
```

Also add one new test:

```js
test("buildScribeTools returns neutral shape (no OpenAI function envelope)", () => {
  for (const tool of buildScribeTools()) {
    assert.equal(tool.type, undefined);
    assert.equal(tool.function, undefined);
    assert.equal(typeof tool.name, "string");
    assert.equal(typeof tool.description, "string");
    assert.equal(tool.parameters.type, "object");
  }
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: schema tests FAIL (`t.name` undefined under the old shape).

- [ ] **Step 3: Flatten the shape in `engine/schemas.js`**

For each of the five tool entries, remove the `type: "function"` and `function:` wrapper so each entry is directly `{ name, description, parameters }`. Content of name/description/parameters is unchanged. Example for the first entry:

```js
return [
  {
    name: "upsert_node",
    description: "Create or update a skill-graph node. ...(unchanged text)...",
    parameters: { /* unchanged */ }
  },
  // ...same flattening for add_edge, log_hypothesis, propose_experiment, note_memory
];
```

- [ ] **Step 4: Run schema tests**

Run: `npm test`
Expected: schema tests pass; **scribe tests now fail** (they still pass OpenAI-shaped calls) — that's Task 3's job. Confirm the failures are only in `scribe.test.js`.

- [ ] **Step 5: Commit**

```bash
git add engine/schemas.js tests/engine/schemas.test.js
git commit -m "schemas: emit provider-neutral tool shape

Providers now own wire-format envelopes (OpenAI function wrapper,
Anthropic input_schema). Scribe tool calls migrate in the next commit."
```

---

### Task 3: Normalized tool calls + normalized request keys in `engine/scribe.js`

The Scribe stops parsing OpenAI `function.arguments` JSON strings. It consumes normalized calls `{ name, args, error? }` (args pre-parsed by the provider; `error` set when the provider couldn't parse). `runScribe` switches to normalized request keys (`maxTokens`, `toolChoice`, `role`).

**Files:**
- Modify: `engine/scribe.js`
- Test: `tests/engine/scribe.test.js`

- [ ] **Step 1: Rewrite the tests to the normalized shape**

In `tests/engine/scribe.test.js`, change every tool-call literal from
`{ type: "function", function: { name, arguments: JSON.stringify({...}) } }`
to `{ name, args: {...} }` (same payload objects, no stringify). The two error tests become:

```js
test("unknown tool name produces an error and no op", () => {
  const result = toolCallsToOpsDetailed([{ name: "do_a_thing", args: {} }]);
  assert.equal(result.ops.length, 0);
  assert.equal(result.errors.length, 1);
});

test("tool call with provider parse error produces an error and no op", () => {
  const result = toolCallsToOpsDetailed([
    { name: "upsert_node", args: null, error: "invalid arguments JSON (Unexpected token)" }
  ]);
  assert.equal(result.ops.length, 0);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /invalid arguments JSON/);
});
```

In the `runScribe` test, the fake provider asserts normalized keys and returns normalized calls:

```js
const fakeProvider = async (request) => {
  assert.ok(Array.isArray(request.tools));
  assert.equal(request.tools[0].function, undefined);   // neutral shape passed through
  assert.equal(request.toolChoice, "auto");
  assert.equal(request.role, "scribe");
  assert.ok(typeof request.maxTokens === "number");
  assert.ok(request.messages[0].content.includes("latest exchange"));
  return {
    toolCalls: [{
      name: "upsert_node",
      args: {
        trunk: "skills",
        branch: "skills.design",
        label: "Tunnel vision",
        evidence: [{ leg: "limitation", summary: "x", source: "user_claim" }]
      }
    }]
  };
};
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: scribe tests FAIL (old code reads `call.function.name`).

- [ ] **Step 3: Update `engine/scribe.js`**

Replace `toolCallsToOpsDetailed` with:

```js
function toolCallsToOpsDetailed(toolCalls) {
  const ops = [];
  const errors = [];
  for (const call of toolCalls || []) {
    const name = call?.name;
    if (call?.error || !call?.args || typeof call.args !== "object") {
      errors.push(`tool ${name || "?"}: ${call?.error || "missing parsed args"}`);
      continue;
    }
    try {
      const op = translate(name, call.args);
      if (op) ops.push(op);
    } catch (err) {
      errors.push(`tool ${name}: ${err.message}`);
    }
  }
  return { ops, errors };
}
```

And in `runScribe`, replace the `providerCall({...})` request with normalized keys:

```js
const result = await providerCall({
  model,
  system,
  messages: [{ role: "user", content: userPayload }],
  tools,
  toolChoice: "auto",
  maxTokens,
  temperature,
  role: "scribe"
});
```

(Translate functions `translateUpsertNode` etc. are unchanged.)

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: all pass (35 tests after the added schema test — count may differ by exactly the tests added/renamed; `fail 0` is the requirement).

- [ ] **Step 5: Commit**

```bash
git add engine/scribe.js tests/engine/scribe.test.js
git commit -m "scribe: consume normalized {name,args} tool calls

Wire-format parsing (OpenAI function.arguments strings, Anthropic
tool_use blocks) moves into the provider layer. runScribe emits
normalized request keys (maxTokens, toolChoice, role)."
```

---

### Task 4: `providers/opencode-go.js` (extraction)

Move all OpenCode Go code out of `server.js` into a provider module implementing the contract. `callOpenCodeGo` and `callProviderForEngine` merge into one `complete()`. **Do not edit server.js yet** (Task 7); the provider is developed and tested standalone.

**Files:**
- Create: `providers/opencode-go.js`
- Test: `tests/providers/opencode-go.test.js`

- [ ] **Step 1: Write failing tests**

Create `tests/providers/opencode-go.test.js`:

```js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createOpenCodeGoProvider } = require("../../providers/opencode-go");

function fakeFetch(responseBody, capture) {
  return async (url, opts) => {
    capture.url = url;
    capture.body = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(responseBody)
    };
  };
}

test("complete: wraps neutral tools in OpenAI envelope, applies min max_tokens, prepends system", async () => {
  const capture = {};
  const provider = createOpenCodeGoProvider({
    env: { OPENCODE_GO_API_KEY: "k", OPENCODE_GO_MIN_MAX_TOKENS: "3000" },
    fetchImpl: fakeFetch({
      model: "glm-5.1",
      choices: [{ message: { content: "hello" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5 }
    }, capture)
  });
  const result = await provider.complete({
    model: "glm-5.1",
    system: "sys",
    messages: [{ role: "user", content: "hi" }],
    maxTokens: 100,
    temperature: 0.5,
    tools: [{ name: "t1", description: "d", parameters: { type: "object", properties: {} } }],
    toolChoice: "auto"
  });
  assert.equal(capture.body.max_tokens, 3000);                       // floor applied
  assert.equal(capture.body.temperature, 0.5);                       // passed through
  assert.deepEqual(capture.body.messages[0], { role: "system", content: "sys" });
  assert.equal(capture.body.tools[0].type, "function");
  assert.equal(capture.body.tools[0].function.name, "t1");
  assert.equal(result.text, "hello");
  assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 5 });
});

test("complete: parses tool_calls into {name,args}; invalid JSON becomes error entry", async () => {
  const capture = {};
  const provider = createOpenCodeGoProvider({
    env: { OPENCODE_GO_API_KEY: "k" },
    fetchImpl: fakeFetch({
      choices: [{
        message: {
          content: "",
          tool_calls: [
            { type: "function", function: { name: "good", arguments: "{\"a\":1}" } },
            { type: "function", function: { name: "bad", arguments: "not json" } }
          ]
        }
      }]
    }, capture)
  });
  const result = await provider.complete({
    model: "m", system: "", messages: [{ role: "user", content: "x" }], maxTokens: 100
  });
  assert.deepEqual(result.toolCalls[0], { name: "good", args: { a: 1 } });
  assert.equal(result.toolCalls[1].name, "bad");
  assert.equal(result.toolCalls[1].args, null);
  assert.match(result.toolCalls[1].error, /invalid arguments JSON/);
});

test("OPENCODE_GO_MODEL locks the model", async () => {
  const capture = {};
  const provider = createOpenCodeGoProvider({
    env: { OPENCODE_GO_API_KEY: "k", OPENCODE_GO_MODEL: "locked-model" },
    fetchImpl: fakeFetch({ choices: [{ message: { content: "y" } }] }, capture)
  });
  assert.equal(provider.modelLocked, true);
  assert.equal(provider.defaultModel, "locked-model");
  await provider.complete({ model: "requested", system: "", messages: [{ role: "user", content: "x" }], maxTokens: 50 });
  assert.equal(capture.body.model, "locked-model");
});

test("empty response (no text, no tool calls) throws 502 with diagnostics", async () => {
  const provider = createOpenCodeGoProvider({
    env: { OPENCODE_GO_API_KEY: "k" },
    fetchImpl: fakeFetch({ choices: [{ message: { content: "", reasoning_content: "hidden" } }] }, {})
  });
  await assert.rejects(
    () => provider.complete({ model: "m", system: "", messages: [{ role: "user", content: "x" }], maxTokens: 50 }),
    (err) => err.status === 502 && /reasoning_content/.test(err.message)
  );
});

test("unconfigured provider reports configured:false", () => {
  const provider = createOpenCodeGoProvider({ env: {} });
  assert.equal(provider.configured, false);
  assert.equal(provider.id, "opencode-go");
  assert.equal(provider.envKey, "OPENCODE_GO_API_KEY");
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL — `Cannot find module '../../providers/opencode-go'`.

- [ ] **Step 3: Create `providers/opencode-go.js`**

Move logic from `server.js` (lines ~245–579 in the current file: `callOpenCodeGo`, `callProviderForEngine`, `streamOpenCodeGo`, `handleOpenCodeStreamFrame`, `toOpenAIChatMessages`, `normalizeMessageContent`, `normalizeOpenAIContent`, `normalizeOpenAIStreamContent`, `extractOpenAIText`, `extractOpenAIReasoning`, `finishEmptyStream`). The provider module:

```js
const OPENCODE_GO_ENDPOINT = "https://opencode.ai/zen/go/v1/chat/completions";
const DEFAULT_MODEL = "glm-5.1";

function createOpenCodeGoProvider({ env = process.env, fetchImpl = fetch } = {}) {
  const apiKey = env.OPENCODE_GO_API_KEY || "";
  const lockedModel = env.OPENCODE_GO_MODEL || "";
  const timeoutMs = Number(env.PAAR_PROVIDER_TIMEOUT_MS || 60000);
  const minMaxTokens = Number(env.OPENCODE_GO_MIN_MAX_TOKENS || 3000);
  const debug = env.PAAR_PROVIDER_DEBUG === "1";

  const provider = {
    id: "opencode-go",
    envKey: "OPENCODE_GO_API_KEY",
    configured: !!apiKey,
    defaultModel: lockedModel || DEFAULT_MODEL,
    modelLocked: !!lockedModel,
    supportsStreaming: true,
    complete,
    stream
  };
  return provider;

  function resolveRequestModel(request) {
    return provider.modelLocked ? provider.defaultModel : (request.model || provider.defaultModel);
  }

  function buildBody(request, streaming) {
    const messages = [];
    if (request.system) messages.push({ role: "system", content: request.system });
    for (const m of request.messages || []) {
      if (m.role !== "user" && m.role !== "assistant") continue;
      messages.push({ role: m.role, content: String(m.content ?? "") });
    }
    const body = {
      model: resolveRequestModel(request),
      messages,
      max_tokens: Math.max(Number(request.maxTokens || 0), minMaxTokens),
      temperature: request.temperature,
      stream: streaming
    };
    if (request.tools?.length) {
      body.tools = request.tools.map(t => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters }
      }));
      if (request.toolChoice) body.tool_choice = request.toolChoice;
    }
    return body;
  }

  async function complete(request) {
    const started = Date.now();
    const body = buildBody(request, false);
    const raw = await doFetch(body, { accept: "application/json" });
    const text = extractOpenAIText(raw);
    const toolCalls = parseToolCalls(raw?.choices?.[0]?.message?.tool_calls);
    if (!text && toolCalls.length === 0) {
      if (debug) console.warn("OpenCode Go returned no visible content:", JSON.stringify(raw).slice(0, 2000));
      const reason = extractOpenAIReasoning(raw)
        ? " It returned reasoning_content without final content; increase OPENCODE_GO_MIN_MAX_TOKENS or use a non-reasoning model."
        : "";
      const err = new Error(`OpenCode Go returned an empty response.${reason}`);
      err.status = 502;
      err.raw = raw;
      throw err;
    }
    return {
      text,
      reasoningText: extractOpenAIReasoning(raw) || "",
      toolCalls,
      usage: raw?.usage
        ? { inputTokens: raw.usage.prompt_tokens, outputTokens: raw.usage.completion_tokens }
        : null,
      model: raw?.model || body.model,
      raw,
      latencyMs: Date.now() - started
    };
  }

  async function doFetch(body, { accept }) { /* moved from server.js: fetchImpl(OPENCODE_GO_ENDPOINT, {headers with Bearer apiKey, AbortController timeout(timeoutMs) mapping AbortError -> 504 "timed out", non-ok -> Error with status + message from body}); returns parsed JSON */ }

  function parseToolCalls(rawCalls) {
    return (rawCalls || []).map(call => {
      const name = call?.function?.name || "?";
      try {
        return { name, args: JSON.parse(call?.function?.arguments || "{}") };
      } catch (err) {
        return { name, args: null, error: `invalid arguments JSON (${err.message})` };
      }
    });
  }

  async function stream(request, sink) {
    // moved from streamOpenCodeGo, with three changes:
    //  - writeSSE(res, "delta", {text}) -> sink.onDelta(text)
    //  - reasoning deltas             -> sink.onReasoning(text)   (no STREAM_REASONING check here; server gates)
    //  - end of stream: empty text    -> sink.onError({message: <finishEmptyStream text>, status: 502})
    //                   otherwise     -> sink.onDone({ text: fullText, model: resolvedModel })
    //  - any error / abort            -> sink.onError({ message, status })
    // handleOpenCodeStreamFrame loses its `res` param and STREAM_REASONING branch; it just returns {text, reasoning, done}.
  }
}

module.exports = { createOpenCodeGoProvider };
```

`doFetch` and `stream` bodies are direct ports of the existing `server.js` code — preserve the timeout mapping (`AbortError` → status 504 message `OpenCode Go timed out after ${timeoutMs}ms`), the non-ok error shape (`OpenCode Go ${status}: ${message}`), the frame-splitting on `/\r?\n\r?\n/`, the `[DONE]` sentinel, and the trailing-buffer flush. The `extractOpenAI*` / `normalizeOpenAI*` helpers move into this file unchanged.

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add providers/opencode-go.js tests/providers/opencode-go.test.js
git commit -m "Extract OpenCode Go into providers/ behind the provider contract

complete() merges the old callOpenCodeGo/callProviderForEngine pair;
stream() emits via a sink instead of writing SSE. Tool calls are
parsed to normalized {name,args} inside the provider. server.js
still uses its old copies until the rewiring commit."
```

---

### Task 5: `providers/anthropic.js`

**Files:**
- Create: `providers/anthropic.js`
- Test: `tests/providers/anthropic.test.js`

- [ ] **Step 1: Write failing tests**

Create `tests/providers/anthropic.test.js`:

```js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createAnthropicProvider } = require("../../providers/anthropic");

function makeFake({ message, events }) {
  const captured = {};
  const client = {
    messages: {
      create: async (params) => { captured.create = params; return message; },
      stream: (params) => {
        captured.stream = params;
        return {
          [Symbol.asyncIterator]: async function* () { for (const e of events || []) yield e; },
          finalMessage: async () => message
        };
      }
    }
  };
  return { client, captured };
}

test("complete: drops temperature, maps tools to input_schema, toolChoice required -> {type:any}", async () => {
  const { client, captured } = makeFake({
    message: {
      model: "claude-opus-4-8",
      stop_reason: "end_turn",
      content: [{ type: "text", text: "hi there" }],
      usage: { input_tokens: 12, output_tokens: 4 }
    }
  });
  const provider = createAnthropicProvider({ env: { ANTHROPIC_API_KEY: "k" }, client });
  const result = await provider.complete({
    model: "claude-opus-4-8",
    system: "sys",
    messages: [{ role: "user", content: "hello" }],
    maxTokens: 500,
    temperature: 0.55,
    tools: [{ name: "t1", description: "d", parameters: { type: "object", properties: {} } }],
    toolChoice: "required"
  });
  assert.equal(captured.create.temperature, undefined);
  assert.equal(captured.create.top_p, undefined);
  assert.equal(captured.create.max_tokens, 500);
  assert.equal(captured.create.system, "sys");
  assert.equal(captured.create.tools[0].input_schema.type, "object");
  assert.deepEqual(captured.create.tool_choice, { type: "any" });
  assert.equal(result.text, "hi there");
  assert.deepEqual(result.usage, { inputTokens: 12, outputTokens: 4 });
});

test("complete: normalizes tool_use blocks and thinking blocks", async () => {
  const { client } = makeFake({
    message: {
      model: "claude-opus-4-8",
      stop_reason: "tool_use",
      content: [
        { type: "thinking", thinking: "considering..." },
        { type: "text", text: "" },
        { type: "tool_use", id: "tu_1", name: "upsert_node", input: { trunk: "skills" } }
      ],
      usage: { input_tokens: 1, output_tokens: 1 }
    }
  });
  const provider = createAnthropicProvider({ env: { ANTHROPIC_API_KEY: "k" }, client });
  const result = await provider.complete({
    model: "claude-opus-4-8", system: "", messages: [{ role: "user", content: "x" }], maxTokens: 100
  });
  assert.deepEqual(result.toolCalls, [{ name: "upsert_node", args: { trunk: "skills" } }]);
  assert.equal(result.reasoningText, "considering...");
});

test("complete: refusal stop_reason throws a clear 502", async () => {
  const { client } = makeFake({
    message: { model: "claude-opus-4-8", stop_reason: "refusal", content: [], usage: null }
  });
  const provider = createAnthropicProvider({ env: { ANTHROPIC_API_KEY: "k" }, client });
  await assert.rejects(
    () => provider.complete({ model: "m", system: "", messages: [{ role: "user", content: "x" }], maxTokens: 50 }),
    (err) => err.status === 502 && /declined/.test(err.message)
  );
});

test("stream: maps text_delta -> onDelta, thinking_delta -> onReasoning, finalMessage -> onDone", async () => {
  const { client } = makeFake({
    message: {
      model: "claude-opus-4-8",
      stop_reason: "end_turn",
      content: [{ type: "text", text: "AB" }],
      usage: { input_tokens: 1, output_tokens: 2 }
    },
    events: [
      { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "A" } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "B" } }
    ]
  });
  const provider = createAnthropicProvider({ env: { ANTHROPIC_API_KEY: "k" }, client });
  const got = { deltas: [], reasoning: [], done: null, errors: [] };
  await provider.stream(
    { model: "claude-opus-4-8", system: "s", messages: [{ role: "user", content: "x" }], maxTokens: 100 },
    {
      onDelta: t => got.deltas.push(t),
      onReasoning: t => got.reasoning.push(t),
      onDone: d => { got.done = d; },
      onError: e => got.errors.push(e)
    }
  );
  assert.deepEqual(got.deltas, ["A", "B"]);
  assert.deepEqual(got.reasoning, ["hmm"]);
  assert.equal(got.done.text, "AB");
  assert.equal(got.errors.length, 0);
});

test("provider identity and defaults", () => {
  const provider = createAnthropicProvider({ env: { ANTHROPIC_API_KEY: "k" } });
  assert.equal(provider.id, "anthropic");
  assert.equal(provider.envKey, "ANTHROPIC_API_KEY");
  assert.equal(provider.defaultModel, "claude-opus-4-8");
  assert.equal(provider.configured, true);
  assert.equal(provider.modelLocked, false);
  assert.equal(provider.supportsStreaming, true);
});

test("unconfigured without key", () => {
  const provider = createAnthropicProvider({ env: {} });
  assert.equal(provider.configured, false);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL — `Cannot find module '../../providers/anthropic'`.

- [ ] **Step 3: Create `providers/anthropic.js`**

```js
const DEFAULT_MODEL = "claude-opus-4-8";

function createAnthropicProvider({ env = process.env, client } = {}) {
  const apiKey = env.ANTHROPIC_API_KEY || "";
  const timeoutMs = Number(env.PAAR_PROVIDER_TIMEOUT_MS || 60000);
  let sdk = client || null;

  function getClient() {
    if (!sdk) {
      const Anthropic = require("@anthropic-ai/sdk");
      sdk = new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 2 });
    }
    return sdk;
  }

  const provider = {
    id: "anthropic",
    envKey: "ANTHROPIC_API_KEY",
    configured: !!apiKey || !!client,
    defaultModel: DEFAULT_MODEL,
    modelLocked: false,
    supportsStreaming: true,
    complete,
    stream
  };
  return provider;

  function buildParams(request) {
    const params = {
      model: request.model || DEFAULT_MODEL,
      max_tokens: Number(request.maxTokens || 1800),
      messages: (request.messages || [])
        .filter(m => m.role === "user" || m.role === "assistant")
        .map(m => ({ role: m.role, content: String(m.content ?? "") }))
    };
    if (request.system) params.system = request.system;
    // Sampling params are intentionally never sent: removed on Opus 4.7+.
    if (request.tools?.length) {
      params.tools = request.tools.map(t => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters
      }));
      if (request.toolChoice === "required") params.tool_choice = { type: "any" };
    }
    return params;
  }

  function normalizeMessage(msg, started) {
    if (msg.stop_reason === "refusal") {
      const err = new Error("Claude declined this request (safety classifiers). Rephrase and try again.");
      err.status = 502;
      throw err;
    }
    let text = "";
    let reasoning = "";
    const toolCalls = [];
    for (const block of msg.content || []) {
      if (block.type === "text") text += block.text || "";
      else if (block.type === "thinking") reasoning += block.thinking || "";
      else if (block.type === "tool_use") toolCalls.push({ name: block.name, args: block.input || {} });
    }
    return {
      text: text.trim(),
      reasoningText: reasoning,
      toolCalls,
      usage: msg.usage
        ? { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens }
        : null,
      model: msg.model || DEFAULT_MODEL,
      raw: msg,
      latencyMs: Date.now() - started
    };
  }

  function toProviderError(err) {
    const wrapped = new Error(`Anthropic: ${err.message || "request failed"}`);
    wrapped.status = Number(err.status || 502);
    return wrapped;
  }

  async function complete(request) {
    const started = Date.now();
    let msg;
    try {
      msg = await getClient().messages.create(buildParams(request));
    } catch (err) {
      throw toProviderError(err);
    }
    return normalizeMessage(msg, started);
  }

  async function stream(request, sink) {
    const params = buildParams(request);
    params.thinking = { type: "adaptive", display: "summarized" };
    try {
      const s = getClient().messages.stream(params);
      for await (const event of s) {
        if (event.type === "content_block_delta") {
          if (event.delta.type === "text_delta" && event.delta.text) sink.onDelta(event.delta.text);
          else if (event.delta.type === "thinking_delta" && event.delta.thinking) sink.onReasoning(event.delta.thinking);
        }
      }
      const final = await s.finalMessage();
      if (final.stop_reason === "refusal") {
        return sink.onError({ message: "Claude declined this request (safety classifiers). Rephrase and try again.", status: 502 });
      }
      const text = (final.content || [])
        .filter(b => b.type === "text")
        .map(b => b.text || "")
        .join("");
      if (!text.trim()) {
        return sink.onError({ message: "Claude returned no visible text.", status: 502 });
      }
      sink.onDone({ text, model: final.model || params.model });
    } catch (err) {
      sink.onError({ message: `Anthropic: ${err.message || "stream failed"}`, status: Number(err.status || 502) });
    }
  }
}

module.exports = { createAnthropicProvider };
```

Note: `require("@anthropic-ai/sdk")` is lazy (inside `getClient`) so tests with an injected fake client never load the SDK.

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add providers/anthropic.js tests/providers/anthropic.test.js
git commit -m "Add Anthropic provider on the official SDK

claude-opus-4-8 default. Sampling params are never sent (removed on
Opus 4.7+). Tools map to input_schema; tool_use blocks normalize to
{name,args}. Streaming requests adaptive thinking with summarized
display and maps thinking deltas onto the reasoning sink."
```

---

### Task 6: `providers/index.js` — selection + model resolution

**Files:**
- Create: `providers/index.js`
- Test: `tests/providers/index.test.js`

- [ ] **Step 1: Write failing tests**

Create `tests/providers/index.test.js`:

```js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolveProvider, resolveModel } = require("../../providers");

test("PAAR_PROVIDER wins when set", () => {
  assert.equal(resolveProvider({ PAAR_PROVIDER: "opencode-go", ANTHROPIC_API_KEY: "a" }).id, "opencode-go");
  assert.equal(resolveProvider({ PAAR_PROVIDER: "anthropic", OPENCODE_GO_API_KEY: "o" }).id, "anthropic");
});

test("inference: ANTHROPIC_API_KEY wins, then OPENCODE_GO_API_KEY, else anthropic unconfigured", () => {
  assert.equal(resolveProvider({ ANTHROPIC_API_KEY: "a", OPENCODE_GO_API_KEY: "o" }).id, "anthropic");
  assert.equal(resolveProvider({ OPENCODE_GO_API_KEY: "o" }).id, "opencode-go");
  const fallback = resolveProvider({});
  assert.equal(fallback.id, "anthropic");
  assert.equal(fallback.configured, false);
});

test("resolveModel: locked > requested > role env > PAAR_MODEL > provider default", () => {
  const provider = { modelLocked: false, defaultModel: "default-m" };
  const locked = { modelLocked: true, defaultModel: "locked-m" };
  assert.equal(resolveModel({ role: "interviewer", requestedModel: "req", provider: locked, env: {} }), "locked-m");
  assert.equal(resolveModel({ role: "interviewer", requestedModel: "req", provider, env: { PAAR_INTERVIEWER_MODEL: "role-m" } }), "req");
  assert.equal(resolveModel({ role: "interviewer", requestedModel: "", provider, env: { PAAR_INTERVIEWER_MODEL: "role-m", PAAR_MODEL: "global-m" } }), "role-m");
  assert.equal(resolveModel({ role: "scribe", requestedModel: "", provider, env: { PAAR_MODEL: "global-m" } }), "global-m");
  assert.equal(resolveModel({ role: "scribe", requestedModel: "", provider, env: {} }), "default-m");
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL — `Cannot find module '../../providers'`.

- [ ] **Step 3: Create `providers/index.js`**

```js
const { createAnthropicProvider } = require("./anthropic");
const { createOpenCodeGoProvider } = require("./opencode-go");

function resolveProvider(env = process.env) {
  const choice = (env.PAAR_PROVIDER || "").trim();
  let id;
  if (choice === "anthropic" || choice === "opencode-go") id = choice;
  else if (env.ANTHROPIC_API_KEY) id = "anthropic";
  else if (env.OPENCODE_GO_API_KEY) id = "opencode-go";
  else id = "anthropic";
  return id === "anthropic"
    ? createAnthropicProvider({ env })
    : createOpenCodeGoProvider({ env });
}

function resolveModel({ role, requestedModel, provider, env = process.env }) {
  if (provider.modelLocked) return provider.defaultModel;
  if (requestedModel) return requestedModel;
  const roleEnv = env[`PAAR_${String(role || "").toUpperCase()}_MODEL`];
  if (roleEnv) return roleEnv;
  if (env.PAAR_MODEL) return env.PAAR_MODEL;
  return provider.defaultModel;
}

module.exports = { resolveProvider, resolveModel };
```

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add providers/index.js tests/providers/index.test.js
git commit -m "Add provider selection and per-role model resolution

PAAR_PROVIDER picks explicitly; otherwise inferred from which API key
is set (Anthropic wins). Model resolution: provider lock > request >
PAAR_<ROLE>_MODEL > PAAR_MODEL > provider default."
```

---

### Task 7: Rewire `server.js` onto the provider layer

The big one. `server.js` keeps: routing, SSE encoding, body reading, static serving, run/trace logging, redaction. It loses every provider-specific function.

**Files:**
- Modify: `server.js`

- [ ] **Step 1: Delete the moved code**

Remove from `server.js`: `OPENCODE_GO_ENDPOINT`, `DEFAULT_OPENCODE_GO_MODEL`, `OPENCODE_GO_MIN_MAX_TOKENS` consts; functions `providerConfig`, `callOpenCodeGo`, `callProviderForEngine`, `streamOpenCodeGo`, `handleOpenCodeStreamFrame`, `finishEmptyStream`, `toOpenAIChatMessages`, `normalizeMessageContent`, `normalizeOpenAIContent`, `normalizeOpenAIStreamContent`, `extractOpenAIText`, `extractOpenAIReasoning`. Keep `PROVIDER_TIMEOUT_MS` only if still referenced (it shouldn't be — providers read the env themselves; delete it too).

Add at the top:

```js
const { resolveProvider, resolveModel } = require("./providers");
```

- [ ] **Step 2: New health handler body**

```js
if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/__paar_health")) {
  const provider = resolveProvider();
  return json(res, 200, {
    local: true,
    provider: provider.id,
    model: resolveModel({ role: "interviewer", requestedModel: "", provider }),
    configured: provider.configured,
    streaming: provider.supportsStreaming,
    streamReasoning: STREAM_REASONING
  });
}
```

- [ ] **Step 3: New `handleMessages`**

```js
async function handleMessages(req, res, { stream = false } = {}) {
  const provider = resolveProvider();
  if (!provider.configured) {
    if (stream) {
      startSSE(res);
      writeSSE(res, "error", { message: `${provider.envKey} not set`, provider: provider.id });
      return res.end();
    }
    return json(res, 503, { error: `${provider.envKey} not set`, provider: provider.id });
  }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (err) {
    return json(res, 400, { error: err.message || "Invalid JSON body" });
  }

  const role = "interviewer";
  const request = {
    model: resolveModel({ role, requestedModel: payload.model, provider }),
    system: typeof payload.system === "string" ? payload.system : flattenContent(payload.system),
    messages: (payload.messages || [])
      .filter(m => m.role === "user" || m.role === "assistant")
      .map(m => ({ role: m.role, content: flattenContent(m.content) })),
    maxTokens: Number(payload.max_tokens || 1024),
    temperature: payload.temperature,
    role
  };

  try {
    if (stream && provider.supportsStreaming) {
      startSSE(res);
      return provider.stream(request, makeSseSink(res, provider, request));
    }
    const result = await provider.complete(request);
    return json(res, 200, {
      id: result.raw?.id || `${provider.id}-${Date.now()}`,
      type: "message",
      role: "assistant",
      model: result.model,
      content: [{ type: "text", text: result.text }],
      stop_reason: null,
      usage: result.usage
        ? { input_tokens: result.usage.inputTokens, output_tokens: result.usage.outputTokens }
        : undefined,
      raw_provider: provider.id
    });
  } catch (err) {
    const status = Number(err.status || 502);
    if (stream) {
      startSSE(res);
      writeSSE(res, "error", { message: err.message || "Model provider request failed", provider: provider.id });
      return res.end();
    }
    return json(res, status, { error: err.message || "Model provider request failed", provider: provider.id });
  }
}

function flattenContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content ?? "");
  return content
    .map(part => (typeof part === "string" ? part : part?.text || ""))
    .filter(Boolean)
    .join("\n");
}

function makeSseSink(res, provider, request) {
  let fullText = "";
  let reasoningText = "";
  return {
    onDelta(text) {
      fullText += text;
      writeSSE(res, "delta", { text });
    },
    onReasoning(text) {
      reasoningText += text;
      if (STREAM_REASONING) writeSSE(res, "reasoning", { text });
    },
    async onDone({ text, model }) {
      if (LOG_REASONING) {
        await writeTraceLog({
          provider: provider.id, model, mode: "stream",
          request: { model: request.model, system: request.system, messages: request.messages, max_tokens: request.maxTokens },
          visibleText: text || fullText, reasoningText
        });
      }
      writeSSE(res, "done", { text: text || fullText, provider: provider.id, model });
      res.end();
    },
    async onError({ message }) {
      if (LOG_REASONING && (fullText || reasoningText)) {
        await writeTraceLog({
          provider: provider.id, model: request.model, mode: "stream",
          request: { model: request.model, system: request.system, messages: request.messages, max_tokens: request.maxTokens },
          visibleText: fullText, reasoningText
        });
      }
      writeSSE(res, "error", { message, provider: provider.id });
      res.end();
    }
  };
}
```

- [ ] **Step 4: New `handleEngineTurn` provider wiring**

The state/parse/apply/tick logic is unchanged. The provider-touching parts become:

```js
const provider = resolveProvider();
// ... stateBefore / message / system / messages unchanged ...
const role = "interviewer";
const model = resolveModel({ role, requestedModel: body.model || stateBefore.local?.model, provider });
const request = {
  model,
  system,
  messages,
  maxTokens: Number(body.maxTokens || body.max_tokens || 1800),
  temperature: body.temperature === undefined ? 0.55 : Number(body.temperature),
  role
};
// unconfigured branch: unchanged shape, still writes a run with `${provider.envKey} not set`

const providerResult = await provider.complete(request);
// providerResult has the same fields the old callProviderForEngine returned
// (text, reasoningText, toolCalls, usage, model, raw, latencyMs) — parse/apply unchanged.
```

And the Scribe block:

```js
if (SCRIBE_ENABLED) {
  try {
    const scribeView = deriveScribeView(stateBefore, { user: message, paar: parse.spoken });
    const scribeModel = resolveModel({ role: "scribe", requestedModel: body.model || stateBefore.local?.model, provider });
    scribeResult = await runScribe(scribeView, {
      providerCall: (req) => provider.complete(req),
      model: scribeModel
    });
    mergeResult = mergeOps(parse.ops, scribeResult.ops);
    opsToApply = mergeResult.ops;
  } catch (scribeErr) { /* unchanged fallback */ }
}
```

Also update `redactEngineRequest` / `redactProviderRequest` call sites if their field names changed (`max_tokens` → `maxTokens` in the request object): keep run-log output stable by writing `max_tokens: request.maxTokens` in `redactEngineRequest`:

```js
function redactEngineRequest(request) {
  return {
    model: request.model,
    system: request.system,
    messages: request.messages,
    max_tokens: request.maxTokens,
    temperature: request.temperature
  };
}
```

Delete `redactProviderRequest` (its only callers moved into providers; trace logging now builds its object inline in `makeSseSink`).

- [ ] **Step 5: Run tests + boot check**

Run: `npm test`
Expected: all pass.

Run (background): `npm start`, then `curl -s http://localhost:3000/health`
Expected with no env keys: `{"local":true,"provider":"anthropic","model":"claude-opus-4-8","configured":false,"streaming":true,...}`.
Then `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/` → `200`; same for `/workbench.html`. Stop the server.

Also boot once with a dummy OpenCode key to check inference: `OPENCODE_GO_API_KEY=x npm start` → `/health` shows `"provider":"opencode-go","configured":true`. Stop it.

- [ ] **Step 6: Commit**

```bash
git add server.js
git commit -m "Rewire server onto the provider layer

server.js keeps routing, SSE encoding, run/trace logging, and static
serving; all provider wire-format code now lives in providers/.
Health reports the resolved provider; engine turns and the Scribe
resolve models per role."
```

---

### Task 8: Frontend — provider select, defaults, startup command

**Files:**
- Modify: `index.html` (provider select), `js/storage.js` (defaults), `js/app.js` (`buildLocalCommand`)

- [ ] **Step 1: Add the Anthropic option (default) to the select in `index.html`**

```html
<select id="local-provider-input">
  <option value="anthropic">Anthropic (Claude)</option>
  <option value="opencode-go">OpenCode Go</option>
</select>
```

And change the model input placeholder to reflect the new default:

```html
<input type="text" id="local-model-input" placeholder="provider default (claude-opus-4-8)" autocomplete="off" />
```

- [ ] **Step 2: Update defaults in `js/storage.js`**

In `defaultState()`, the `local` block changes `provider` to `"anthropic"` and `model` to `""` (empty means "let the server resolve the default"):

```js
local: {
  provider: "anthropic",
  model: "",
  // remaining fields unchanged (streamReasoning, logReasoning, minOutputTokens, timeoutMs)
}
```

(Existing saved states keep their stored values — `loadState` deep-merges; no migration needed.)

- [ ] **Step 3: Make `buildLocalCommand` provider-aware in `js/app.js`**

```js
function buildLocalCommand(state) {
  const config = state.local || {};
  const provider = config.provider || "anthropic";
  const lines = [
    "cd C:\\Users\\GlendonHass\\workspace\\claude\\paar",
    `$env:PAAR_PROVIDER = "${provider}"`
  ];
  if (provider === "anthropic") {
    lines.push(`$env:ANTHROPIC_API_KEY = "paste-your-key-here"`);
  } else {
    lines.push(
      `$env:OPENCODE_GO_API_KEY = "paste-your-key-here"`,
      `$env:OPENCODE_GO_MIN_MAX_TOKENS = "${config.minOutputTokens || 5000}"`
    );
  }
  lines.push(
    `$env:PAAR_PROVIDER_TIMEOUT_MS = "${config.timeoutMs || 60000}"`,
    `$env:PAAR_STREAM_REASONING = "${config.streamReasoning ? "1" : "0"}"`,
    `$env:PAAR_LOG_REASONING = "${config.logReasoning ? "1" : "0"}"`,
    "npm start"
  );
  return lines.join("\n");
}
```

- [ ] **Step 4: Manual check**

Run `npm start`, open `http://localhost:3000`, open Settings: provider select shows both options with Anthropic first; switching provider and clicking "Copy startup command" / viewing the command output shows the right key line per provider. Stop the server.

- [ ] **Step 5: Commit**

```bash
git add index.html js/storage.js js/app.js
git commit -m "Settings: Anthropic as default provider, provider-aware startup command"
```

---

### Task 9: README truth-up for the provider layer

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Rewrite the Local Mode provider section**

Replace the OpenCode Go-only setup with both providers. New content for the setup area (keep the README's voice):

````markdown
## Local Mode

Install once:

```bash
npm install
```

Anthropic (default provider):

```powershell
$env:ANTHROPIC_API_KEY = "..."
npm start
```

OpenCode Go:

```powershell
$env:PAAR_PROVIDER = "opencode-go"
$env:OPENCODE_GO_API_KEY = "..."
npm start
```

`PAAR_PROVIDER` (`anthropic` | `opencode-go`) picks the provider explicitly.
If unset, the server infers it from which API key is present
(`ANTHROPIC_API_KEY` wins). With neither key, the app runs in demo mode.

Model selection, most specific wins:

1. `OPENCODE_GO_MODEL` (OpenCode Go only — locks the model)
2. The model saved in Settings (sent with each request)
3. `PAAR_INTERVIEWER_MODEL` / `PAAR_SCRIBE_MODEL` (per agent role)
4. `PAAR_MODEL`
5. Provider default (`claude-opus-4-8` for Anthropic, `glm-5.1` for OpenCode Go)
````

Replace the now-stale sentence "OpenCode Go is currently the only provider; the server is configured by `OPENCODE_GO_API_KEY` alone." Audit the rest: the `OPENCODE_GO_MIN_MAX_TOKENS` paragraph stays but is marked OpenCode Go-specific; the reasoning-trace paragraphs now also apply to Anthropic (summarized adaptive-thinking deltas stream as reasoning when `PAAR_STREAM_REASONING=1`) — say so. The "Project layout" section gains one bullet:

```markdown
- `providers/` — model providers (Anthropic via official SDK, OpenCode Go) behind one interface
```

- [ ] **Step 2: Verify claims against code**

Cross-check every env var named in the README against `providers/*.js` + `server.js` (grep each name). Fix mismatches.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "README: document the provider layer and model resolution"
```

---

### Task 10: End-to-end verification + acceptance

**Files:** none (verification; fixes get their own commits)

- [ ] **Step 1: Full suite + unconfigured boot**

`npm test` → all pass. Boot with no keys → `/health` shows `anthropic` unconfigured; app falls to demo mode in a browser-equivalent check (`curl /` 200 is the proxy; actual demo-mode behavior was Phase 1-verified and the detection contract didn't change).

- [ ] **Step 2: Live Anthropic check (only if `ANTHROPIC_API_KEY` is available in the environment)**

With the key set: boot, `/health` shows `configured: true`. POST a real turn:

```bash
curl -s -X POST http://localhost:3000/engine/turn -H "content-type: application/json" \
  -d '{"message":"I am a structural engineer who also does standup comedy.","state":{}}'
```

Expected: 200 JSON run with non-empty `text`, `parse.ops` present, no `error`. Then repeat with `PAAR_SCRIBE_ENABLED=1` and confirm the run JSON / `.paar-traces/*.tick.json` contains scribe ops and a merge result. Also test streaming: `curl -N -s -X POST "http://localhost:3000/v1/messages?stream=1" -H "content-type: application/json" -d '{"model":"","system":"Reply with one short sentence.","messages":[{"role":"user","content":"Say hi."}],"max_tokens":200}'` → SSE `delta` events then `done`.

**If no key is available:** state that explicitly in the report and leave this as a documented manual checklist for the user; the spec's acceptance criterion 1 then closes only after the user runs it.

- [ ] **Step 3: Acceptance walk (spec §5)**

1. Anthropic-only path works (Step 2, or user-deferred).
2. OpenCode Go regression: `npm test` covers translation; if an OpenCode key is available do one manual turn, else note as covered-by-tests.
3. No keys → demo (Step 1).
4. `npm test` passes with the new provider tests.
5. `grep -n "opencode\|openai\|anthropic" server.js` shows no wire-format code (only the `providers/` require and provider-id pass-throughs).
6. README documents the new env vars (Task 9).

Report results with `git log --oneline main..HEAD`.
