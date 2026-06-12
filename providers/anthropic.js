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
        ? {
            inputTokens: msg.usage.input_tokens,
            outputTokens: msg.usage.output_tokens,
            cachedInputTokens: msg.usage.cache_read_input_tokens || 0,
            cacheWriteTokens: msg.usage.cache_creation_input_tokens || 0
          }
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
