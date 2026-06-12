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
  assert.equal(result.usage.inputTokens, 12);
  assert.equal(result.usage.outputTokens, 4);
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
