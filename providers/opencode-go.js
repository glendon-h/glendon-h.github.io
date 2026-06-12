const OPENCODE_GO_ENDPOINT = "https://opencode.ai/zen/go/v1/chat/completions";
const DEFAULT_OPENCODE_GO_MODEL = "glm-5.1";

function createOpenCodeGoProvider({ env = process.env, fetchImpl = fetch } = {}) {
  const apiKey = env.OPENCODE_GO_API_KEY || "";
  const defaultModel = env.OPENCODE_GO_MODEL || DEFAULT_OPENCODE_GO_MODEL;
  const modelLocked = !!env.OPENCODE_GO_MODEL;
  const timeoutMs = Number(env.PAAR_PROVIDER_TIMEOUT_MS || 60000);
  const minMaxTokens = Number(env.OPENCODE_GO_MIN_MAX_TOKENS || 3000);
  const debug = env.PAAR_PROVIDER_DEBUG === "1";

  function resolveModel(request) {
    return modelLocked ? defaultModel : request.model || defaultModel;
  }

  function buildBody(request, streaming) {
    return {
      model: resolveModel(request),
      messages: toOpenAIChatMessages(request),
      max_tokens: Math.max(Number(request.maxTokens || 0), minMaxTokens),
      temperature: request.temperature,
      stream: streaming,
      ...(request.tools ? { tools: request.tools.map(toOpenAITool) } : {}),
      ...(request.toolChoice ? { tool_choice: request.toolChoice } : {})
    };
  }

  async function doFetch(body) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetchImpl(OPENCODE_GO_ENDPOINT, {
      method: "POST",
      headers: {
        "authorization": `Bearer ${apiKey}`,
        "content-type": "application/json"
      },
      body: JSON.stringify(body),
      signal: controller.signal
    }).catch(err => {
      if (err.name === "AbortError") {
        const timeoutErr = new Error(`OpenCode Go timed out after ${timeoutMs}ms`);
        timeoutErr.status = 504;
        throw timeoutErr;
      }
      throw err;
    }).finally(() => clearTimeout(timeout));

    const bodyText = await response.text();
    let data = null;
    try {
      data = bodyText ? JSON.parse(bodyText) : null;
    } catch (_) {}

    if (!response.ok) {
      const message = data?.error?.message || data?.message || bodyText.slice(0, 300) || response.statusText;
      const err = new Error(`OpenCode Go ${response.status}: ${message}`);
      err.status = response.status;
      throw err;
    }

    return data;
  }

  async function complete(request) {
    const started = Date.now();
    const resolvedModel = resolveModel(request);
    const raw = await doFetch(buildBody(request, false));

    const text = extractOpenAIText(raw);
    const rawToolCalls = raw?.choices?.[0]?.message?.tool_calls || [];
    if (!text && rawToolCalls.length === 0) {
      if (debug) {
        console.warn("OpenCode Go returned no visible content:", JSON.stringify(raw).slice(0, 2000));
      }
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
      toolCalls: parseToolCalls(rawToolCalls),
      usage: raw?.usage ? {
        inputTokens: raw.usage.prompt_tokens,
        outputTokens: raw.usage.completion_tokens,
        cachedInputTokens:
          raw.usage.prompt_tokens_details?.cached_tokens ??
          raw.usage.prompt_cache_hit_tokens ??
          0
      } : null,
      model: raw?.model || resolvedModel,
      raw,
      latencyMs: Date.now() - started
    };
  }

  async function stream(request, sink) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const resolvedModel = resolveModel(request);
    let fullText = "";
    let reasoningText = "";

    try {
      const response = await fetchImpl(OPENCODE_GO_ENDPOINT, {
        method: "POST",
        headers: {
          "authorization": `Bearer ${apiKey}`,
          "content-type": "application/json",
          "accept": "text/event-stream"
        },
        body: JSON.stringify(buildBody(request, true)),
        signal: controller.signal
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        sink.onError({
          message: `OpenCode Go ${response.status}: ${text.slice(0, 300) || response.statusText}`,
          status: response.status
        });
        return;
      }

      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() || "";
        for (const frame of frames) {
          const result = handleStreamFrame(frame, sink);
          if (result.done) {
            if (!fullText.trim()) return finishEmptyStream(sink, !!reasoningText);
            sink.onDone({ text: fullText, model: resolvedModel });
            return;
          }
          if (result.reasoning) reasoningText += result.reasoning;
          if (result.text) {
            fullText += result.text;
            sink.onDelta(result.text);
          }
        }
      }

      if (buffer.trim()) {
        const result = handleStreamFrame(buffer, sink);
        if (result.reasoning) reasoningText += result.reasoning;
        if (result.text) {
          fullText += result.text;
          sink.onDelta(result.text);
        }
      }

      if (!fullText.trim()) return finishEmptyStream(sink, !!reasoningText);
      sink.onDone({ text: fullText, model: resolvedModel });
    } catch (err) {
      const aborted = err.name === "AbortError";
      const message = aborted
        ? `OpenCode Go timed out after ${timeoutMs}ms`
        : err.message || "OpenCode Go stream failed";
      sink.onError({ message, status: aborted ? 504 : err.status });
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    id: "opencode-go",
    envKey: "OPENCODE_GO_API_KEY",
    configured: !!apiKey,
    defaultModel,
    modelLocked,
    supportsStreaming: true,
    complete,
    stream
  };
}

function toOpenAITool(tool) {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  };
}

function parseToolCalls(rawCalls) {
  return (rawCalls || []).map(call => {
    const name = call?.function?.name;
    try {
      return { name, args: JSON.parse(call?.function?.arguments || "{}") };
    } catch (err) {
      return { name, args: null, error: `invalid arguments JSON (${err.message})` };
    }
  });
}

function handleStreamFrame(frame, sink) {
  const dataLines = frame
    .split(/\r?\n/)
    .filter(line => line.startsWith("data:"))
    .map(line => line.replace(/^data:\s*/, ""));
  if (!dataLines.length) return {};

  let text = "";
  let reasoning = "";
  for (const line of dataLines) {
    if (line === "[DONE]") return { done: true, text, reasoning };
    let data = null;
    try {
      data = JSON.parse(line);
    } catch (_) {
      continue;
    }
    const choice = data?.choices?.[0];
    const delta = choice?.delta || choice?.message || {};
    text += normalizeOpenAIStreamContent(delta.content) ||
      normalizeOpenAIStreamContent(choice?.text) ||
      normalizeOpenAIStreamContent(data?.content);
    const reasoningDelta = normalizeOpenAIStreamContent(delta.reasoning_content) ||
      normalizeOpenAIStreamContent(choice?.message?.reasoning_content);
    if (reasoningDelta) {
      reasoning += reasoningDelta;
      sink.onReasoning(reasoningDelta);
    }
  }
  return { text, reasoning };
}

function finishEmptyStream(sink, sawReasoning) {
  const message = sawReasoning
    ? "OpenCode Go streamed reasoning_content but no final visible content. Increase OPENCODE_GO_MIN_MAX_TOKENS or try a non-reasoning model."
    : "OpenCode Go stream completed without visible content.";
  sink.onError({ message, status: 502 });
}

function flattenSystem(system) {
  if (Array.isArray(system)) return system.map(b => b.text).join("\n\n");
  return system ? String(system) : "";
}

function toOpenAIChatMessages(request) {
  const messages = [];
  const sys = flattenSystem(request.system);
  if (sys) messages.push({ role: "system", content: sys });
  for (const message of request.messages || []) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    messages.push({ role: message.role, content: normalizeMessageContent(message.content) });
  }
  return messages;
}

function normalizeMessageContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content ?? "");
  return content
    .map(part => typeof part === "string" ? part : part?.text || "")
    .filter(Boolean)
    .join("\n");
}

function normalizeOpenAIContent(content) {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return String(content ?? "").trim();
  return content
    .map(part => {
      if (typeof part === "string") return part;
      if (typeof part?.text === "string") return part.text;
      if (typeof part?.content === "string") return part.content;
      if (part?.type === "text" && typeof part?.value === "string") return part.value;
      if (part?.type === "output_text" && typeof part?.text === "string") return part.text;
      return "";
    })
    .filter(Boolean)
    .join("\n")
    .trim();
}

function normalizeOpenAIStreamContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content ?? "");
  return content
    .map(part => {
      if (typeof part === "string") return part;
      if (typeof part?.text === "string") return part.text;
      if (typeof part?.content === "string") return part.content;
      if (part?.type === "text" && typeof part?.value === "string") return part.value;
      if (part?.type === "output_text" && typeof part?.text === "string") return part.text;
      return "";
    })
    .join("");
}

function extractOpenAIText(data) {
  const choice = data?.choices?.[0];
  return normalizeOpenAIContent(choice?.message?.content) ||
    normalizeOpenAIContent(choice?.text) ||
    normalizeOpenAIContent(choice?.delta?.content) ||
    normalizeOpenAIContent(data?.message?.content) ||
    normalizeOpenAIContent(data?.content) ||
    normalizeOpenAIContent(data?.output_text) ||
    normalizeOpenAIContent(data?.text);
}

function extractOpenAIReasoning(data) {
  const choice = data?.choices?.[0];
  return normalizeOpenAIContent(choice?.message?.reasoning_content) ||
    normalizeOpenAIContent(choice?.delta?.reasoning_content) ||
    normalizeOpenAIContent(data?.reasoning_content);
}

module.exports = { createOpenCodeGoProvider };
