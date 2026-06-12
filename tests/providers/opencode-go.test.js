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
  assert.equal(capture.body.max_tokens, 3000);
  assert.equal(capture.body.temperature, 0.5);
  assert.deepEqual(capture.body.messages[0], { role: "system", content: "sys" });
  assert.equal(capture.body.tools[0].type, "function");
  assert.equal(capture.body.tools[0].function.name, "t1");
  assert.equal(result.text, "hello");
  assert.equal(result.usage.inputTokens, 10);
  assert.equal(result.usage.outputTokens, 5);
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
