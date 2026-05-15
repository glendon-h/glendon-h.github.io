const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { buildSystemPrompt } = require("./engine/prompt");
const { parseOps } = require("./engine/parse");
const { normalizeState, toMessages } = require("./engine/state");
const { applyOpsToState } = require("./engine/apply");
const { writeRun, listRuns, readRun } = require("./engine/run-log");
const { deriveScribeView } = require("./engine/views");
const { runScribe } = require("./engine/scribe");
const { buildTick, mergeOps, persistTick } = require("./engine/tick");

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const OPENCODE_GO_ENDPOINT = "https://opencode.ai/zen/go/v1/chat/completions";
const DEFAULT_OPENCODE_GO_MODEL = "glm-5.1";
const PROVIDER_TIMEOUT_MS = Number(process.env.PAAR_PROVIDER_TIMEOUT_MS || 60000);
const OPENCODE_GO_MIN_MAX_TOKENS = Number(process.env.OPENCODE_GO_MIN_MAX_TOKENS || 3000);
const STREAM_REASONING = process.env.PAAR_STREAM_REASONING === "1";
const LOG_REASONING = process.env.PAAR_LOG_REASONING === "1" || STREAM_REASONING;
const TRACE_DIR = path.join(ROOT, ".paar-traces");
const SCRIBE_ENABLED = process.env.PAAR_SCRIBE_ENABLED === "1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/__paar_health")) {
      const provider = providerConfig();
      return json(res, 200, {
        local: true,
        provider: provider.id,
        model: provider.model,
        configured: provider.configured,
        streaming: provider.id === "opencode-go",
        streamReasoning: STREAM_REASONING
      });
    }

    if (req.method === "POST" && url.pathname === "/v1/messages") {
      return handleMessages(req, res, { stream: url.searchParams.get("stream") === "1" });
    }

    if (req.method === "POST" && url.pathname === "/engine/turn") {
      return handleEngineTurn(req, res);
    }

    if (req.method === "GET" && url.pathname === "/engine/runs") {
      return json(res, 200, { runs: await listRuns() });
    }

    if (req.method === "GET" && url.pathname.startsWith("/engine/runs/")) {
      const id = decodeURIComponent(url.pathname.slice("/engine/runs/".length));
      return json(res, 200, await readRun(id));
    }

    if ((req.method === "GET" || req.method === "HEAD") && isStaticPath(url.pathname)) {
      return serveStatic(url.pathname, req, res);
    }

    return json(res, 404, { error: "Not found" });
  } catch (err) {
    console.error(err);
    return json(res, 500, { error: "Internal server error" });
  }
});

server.listen(PORT, () => {
  console.log(`Paar running at http://localhost:${PORT}`);
});

async function handleMessages(req, res, { stream = false } = {}) {
  const provider = providerConfig();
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

  try {
    if (stream && provider.id === "opencode-go") {
      return streamOpenCodeGo(payload, provider, res);
    }

    const response = await callOpenCodeGo(payload, provider);
    return json(res, 200, response);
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

async function handleEngineTurn(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (err) {
    return json(res, 400, { error: err.message || "Invalid JSON body" });
  }

  const provider = providerConfig();
  const stateBefore = normalizeState(body.state || {});
  const message = String(body.message || "").trim();
  if (message) {
    stateBefore.transcript.push({ role: "user", content: message, ts: Date.now() });
    stateBefore.session.turnCount += 1;
  }

  const system = buildSystemPrompt({ user: stateBefore.user, state: stateBefore });
  const messages = toMessages(stateBefore.transcript);
  const model = body.model || stateBefore.local?.model || provider.model;
  const request = {
    model,
    system,
    messages,
    max_tokens: Number(body.maxTokens || body.max_tokens || 1800),
    temperature: body.temperature === undefined ? 0.55 : Number(body.temperature)
  };

  if (!provider.configured) {
    const run = await writeRun({
      provider: provider.id,
      model,
      request: redactEngineRequest(request),
      stateBefore,
      stateAfter: stateBefore,
      error: `${provider.envKey} not set`
    });
    return json(res, 503, run);
  }

  try {
    const providerResult = await callProviderForEngine(request, provider);
    const parse = parseOps(providerResult.text);
    let opsToApply = parse.ops;
    let scribeResult = null;
    let mergeResult = null;
    const tick = buildTick({ userMessage: message, state: stateBefore });

    if (SCRIBE_ENABLED) {
      try {
        const scribeView = deriveScribeView(stateBefore, {
          user: message,
          paar: parse.spoken
        });
        scribeResult = await runScribe(scribeView, {
          providerCall: async (req) => callProviderForEngine(req, provider),
          model
        });
        mergeResult = mergeOps(parse.ops, scribeResult.ops);
        opsToApply = mergeResult.ops;
      } catch (scribeErr) {
        console.warn("Scribe run failed, falling back to legacy ops:", scribeErr.message);
        scribeResult = { error: scribeErr.message };
      }
    }

    const applied = applyOpsToState(stateBefore, opsToApply);
    const stateAfter = applied.state;
    stateAfter.transcript.push({
      role: "paar",
      content: parse.spoken,
      raw: providerResult.text,
      ts: Date.now()
    });

    tick.paarText = parse.spoken;
    tick.legacyOps = parse.ops;
    tick.scribe = scribeResult;
    tick.merge = mergeResult;
    tick.applied = applied.applied;
    tick.rejected = applied.rejected;
    await persistTick(tick).catch(err => console.warn("Tick persist failed:", err.message));

    const run = await writeRun({
      provider: provider.id,
      model: providerResult.model || model,
      request: redactEngineRequest(request),
      stateBefore,
      stateAfter,
      rawResponse: redactProviderPayload(providerResult.raw),
      text: providerResult.text,
      reasoningText: providerResult.reasoningText || "",
      usage: providerResult.usage || null,
      latencyMs: providerResult.latencyMs,
      parse,
      appliedOps: applied.applied,
      rejectedOps: applied.rejected
    });
    return json(res, 200, run);
  } catch (err) {
    const run = await writeRun({
      provider: provider.id,
      model,
      request: redactEngineRequest(request),
      stateBefore,
      stateAfter: stateBefore,
      error: err.message || "Engine turn failed",
      status: Number(err.status || 502)
    });
    return json(res, Number(err.status || 502), run);
  }
}

function providerConfig() {
  return {
    id: "opencode-go",
    envKey: "OPENCODE_GO_API_KEY",
    apiKey: process.env.OPENCODE_GO_API_KEY || "",
    model: process.env.OPENCODE_GO_MODEL || DEFAULT_OPENCODE_GO_MODEL,
    modelLocked: !!process.env.OPENCODE_GO_MODEL,
    configured: !!process.env.OPENCODE_GO_API_KEY
  };
}

async function callOpenCodeGo(payload, provider) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  const response = await fetch(OPENCODE_GO_ENDPOINT, {
    method: "POST",
    headers: {
      "authorization": `Bearer ${provider.apiKey}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      model: provider.modelLocked ? provider.model : payload.model || provider.model,
      messages: toOpenAIChatMessages(payload),
      max_tokens: Math.max(Number(payload.max_tokens || 0), OPENCODE_GO_MIN_MAX_TOKENS),
      temperature: payload.temperature,
      stream: false
    }),
    signal: controller.signal
  }).catch(err => {
    if (err.name === "AbortError") {
      const timeoutErr = new Error(`OpenCode Go timed out after ${PROVIDER_TIMEOUT_MS}ms`);
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  }).finally(() => clearTimeout(timeout));

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (_) {}

  if (!response.ok) {
    const message = data?.error?.message || data?.message || text.slice(0, 300) || response.statusText;
    const err = new Error(`OpenCode Go ${response.status}: ${message}`);
    err.status = response.status;
    throw err;
  }

  const normalizedText = extractOpenAIText(data);
  if (!normalizedText) {
    if (process.env.PAAR_PROVIDER_DEBUG === "1") {
      console.warn("OpenCode Go returned no visible content:", JSON.stringify(redactProviderPayload(data)).slice(0, 2000));
    }
    if (LOG_REASONING) {
      await writeTraceLog({
        provider: provider.id,
        model: provider.modelLocked ? provider.model : payload.model || provider.model,
        mode: "non-stream",
        request: redactProviderRequest(payload, provider),
        visibleText: "",
        reasoningText: extractOpenAIReasoning(data),
        raw: redactProviderPayload(data)
      });
    }
    const reason = data?.choices?.[0]?.message?.reasoning_content
      ? ` It returned reasoning_content without final content; try increasing OPENCODE_GO_MIN_MAX_TOKENS or using a non-reasoning model.`
      : "";
    const err = new Error(`OpenCode Go returned an empty response.${reason}`);
    err.status = 502;
    throw err;
  }
  return {
    id: data?.id || `opencode-go-${Date.now()}`,
    type: "message",
    role: "assistant",
    model: data?.model || provider.model,
    content: [{ type: "text", text: normalizedText }],
    stop_reason: data?.choices?.[0]?.finish_reason || null,
    usage: data?.usage ? {
      input_tokens: data.usage.prompt_tokens,
      output_tokens: data.usage.completion_tokens
    } : undefined,
    raw_provider: "opencode-go"
  };
}

async function callProviderForEngine(payload, provider) {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  const resolvedModel = provider.modelLocked ? provider.model : payload.model || provider.model;
  const response = await fetch(OPENCODE_GO_ENDPOINT, {
    method: "POST",
    headers: {
      "authorization": `Bearer ${provider.apiKey}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      model: resolvedModel,
      messages: toOpenAIChatMessages(payload),
      max_tokens: Math.max(Number(payload.max_tokens || 0), OPENCODE_GO_MIN_MAX_TOKENS),
      temperature: payload.temperature,
      stream: false,
      ...(payload.tools ? { tools: payload.tools } : {}),
      ...(payload.tool_choice ? { tool_choice: payload.tool_choice } : {})
    }),
    signal: controller.signal
  }).catch(err => {
    if (err.name === "AbortError") {
      const timeoutErr = new Error(`OpenCode Go timed out after ${PROVIDER_TIMEOUT_MS}ms`);
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  }).finally(() => clearTimeout(timeout));

  const bodyText = await response.text();
  let raw = null;
  try {
    raw = bodyText ? JSON.parse(bodyText) : null;
  } catch (_) {}

  if (!response.ok) {
    const message = raw?.error?.message || raw?.message || bodyText.slice(0, 300) || response.statusText;
    const err = new Error(`OpenCode Go ${response.status}: ${message}`);
    err.status = response.status;
    throw err;
  }

  const text = extractOpenAIText(raw);
  const toolCalls = raw?.choices?.[0]?.message?.tool_calls || [];
  if (!text && toolCalls.length === 0) {
    const reason = extractOpenAIReasoning(raw)
      ? " It returned reasoning_content without final content; increase OPENCODE_GO_MIN_MAX_TOKENS or use a non-reasoning model."
      : "";
    const err = new Error(`OpenCode Go returned an empty response.${reason}`);
    err.status = 502;
    err.raw = raw;
    throw err;
  }

  return {
    raw,
    model: raw?.model || resolvedModel,
    text,
    reasoningText: extractOpenAIReasoning(raw) || "",
    toolCalls,
    usage: raw?.usage || null,
    latencyMs: Date.now() - started
  };
}

async function streamOpenCodeGo(payload, provider, res) {
  startSSE(res);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  const resolvedModel = provider.modelLocked ? provider.model : payload.model || provider.model;
  let fullText = "";
  let reasoningText = "";

  try {
    const response = await fetch(OPENCODE_GO_ENDPOINT, {
      method: "POST",
      headers: {
        "authorization": `Bearer ${provider.apiKey}`,
        "content-type": "application/json",
        "accept": "text/event-stream"
      },
      body: JSON.stringify({
        model: resolvedModel,
        messages: toOpenAIChatMessages(payload),
        max_tokens: Math.max(Number(payload.max_tokens || 0), OPENCODE_GO_MIN_MAX_TOKENS),
        temperature: payload.temperature,
        stream: true
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      writeSSE(res, "error", {
        message: `OpenCode Go ${response.status}: ${text.slice(0, 300) || response.statusText}`,
        provider: provider.id
      });
      return res.end();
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
        const result = handleOpenCodeStreamFrame(frame, res);
        if (result.done) {
          if (LOG_REASONING) await writeTraceLog({ provider: provider.id, model: resolvedModel, mode: "stream", request: redactProviderRequest(payload, provider), visibleText: fullText, reasoningText });
          if (!fullText.trim()) return finishEmptyStream(res, !!reasoningText);
          writeSSE(res, "done", { text: fullText, provider: provider.id, model: resolvedModel });
          return res.end();
        }
        if (result.reasoning) reasoningText += result.reasoning;
        if (result.text) {
          fullText += result.text;
          writeSSE(res, "delta", { text: result.text });
        }
      }
    }

    if (buffer.trim()) {
      const result = handleOpenCodeStreamFrame(buffer, res);
      if (result.reasoning) reasoningText += result.reasoning;
      if (result.text) {
        fullText += result.text;
        writeSSE(res, "delta", { text: result.text });
      }
    }

    if (LOG_REASONING) await writeTraceLog({ provider: provider.id, model: resolvedModel, mode: "stream", request: redactProviderRequest(payload, provider), visibleText: fullText, reasoningText });
    if (!fullText.trim()) return finishEmptyStream(res, !!reasoningText);
    writeSSE(res, "done", { text: fullText, provider: provider.id, model: resolvedModel });
    return res.end();
  } catch (err) {
    const message = err.name === "AbortError"
      ? `OpenCode Go timed out after ${PROVIDER_TIMEOUT_MS}ms`
      : err.message || "OpenCode Go stream failed";
    writeSSE(res, "error", { message, provider: provider.id });
    return res.end();
  } finally {
    clearTimeout(timeout);
  }
}

function handleOpenCodeStreamFrame(frame, res) {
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
      if (STREAM_REASONING) writeSSE(res, "reasoning", { text: reasoningDelta });
    }
  }
  return { text, reasoning };
}

function finishEmptyStream(res, sawReasoning) {
  const reason = sawReasoning
    ? "OpenCode Go streamed reasoning_content but no final visible content. Increase OPENCODE_GO_MIN_MAX_TOKENS or try a non-reasoning model."
    : "OpenCode Go stream completed without visible content.";
  writeSSE(res, "error", { message: reason, provider: "opencode-go" });
  return res.end();
}

function toOpenAIChatMessages(payload) {
  const messages = [];
  if (payload.system) messages.push({ role: "system", content: payload.system });
  for (const message of payload.messages || []) {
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

function redactEngineRequest(request) {
  return {
    ...request,
    messages: request.messages,
    system: request.system
  };
}

function redactProviderRequest(payload, provider) {
  return {
    model: provider.modelLocked ? provider.model : payload.model || provider.model,
    system: payload.system || "",
    messages: payload.messages || [],
    max_tokens: payload.max_tokens,
    temperature: payload.temperature,
    stream: !!payload.stream
  };
}

function redactProviderPayload(data) {
  if (!data || typeof data !== "object") return data;
  const copy = JSON.parse(JSON.stringify(data));
  if (copy.usage) return { ...copy, usage: copy.usage };
  return copy;
}

async function writeTraceLog(entry) {
  try {
    await fs.mkdir(TRACE_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(TRACE_DIR, `${stamp}-${entry.provider}-${entry.model}.json`);
    await fs.writeFile(file, JSON.stringify({
      ts: new Date().toISOString(),
      ...entry
    }, null, 2));
    console.info(`Paar provider trace saved: ${file}`);
  } catch (err) {
    console.warn("Failed to write Paar provider trace:", err.message || err);
  }
}

function isStaticPath(urlPath) {
  return urlPath === "/" ||
    urlPath === "/index.html" ||
    urlPath === "/workbench.html" ||
    urlPath === "/styles.css" ||
    urlPath.startsWith("/js/");
}

async function serveStatic(urlPath, req, res) {
  const relative = urlPath === "/" ? "index.html" : decodeURIComponent(urlPath.slice(1));
  const filePath = path.resolve(ROOT, relative);
  if (!filePath.startsWith(ROOT + path.sep)) return json(res, 403, { error: "Forbidden" });

  try {
    const data = await fs.readFile(filePath);
    res.writeHead(200, {
      "content-type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "cache-control": "no-store"
    });
    if (req.method === "HEAD") return res.end();
    return res.end(data);
  } catch (err) {
    if (err.code === "ENOENT") return json(res, 404, { error: "Not found" });
    throw err;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let body = "";
    req.setEncoding("utf8");
    req.on("data", chunk => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function startSSE(res) {
  if (res.headersSent) return;
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    "connection": "keep-alive",
    "x-accel-buffering": "no"
  });
}

function writeSSE(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function json(res, status, data) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  return res.end(JSON.stringify(data));
}
