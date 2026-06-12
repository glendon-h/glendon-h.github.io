const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { buildSystemBlocks } = require("./engine/prompt");
const { parseOps } = require("./engine/parse");
const { normalizeState, toMessages } = require("./engine/state");
const { applyOpsToState } = require("./engine/apply");
const { writeRun, listRuns, readRun } = require("./engine/run-log");
const { deriveScribeView } = require("./engine/views");
const { runScribe } = require("./engine/scribe");
const { buildTick, mergeOps, persistTick } = require("./engine/tick");
const { resolveProvider, resolveModel } = require("./providers");

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const STREAM_REASONING = process.env.PAAR_STREAM_REASONING === "1";
const LOG_REASONING = process.env.PAAR_LOG_REASONING === "1" || STREAM_REASONING;
const TRACE_DIR = path.join(ROOT, ".paar-traces");
const SCRIBE_ENABLED = process.env.PAAR_SCRIBE_ENABLED === "1";
const TRACE_PERSIST = process.env.PAAR_TRACE === "1";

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

    if (req.method === "POST" && url.pathname === "/v1/messages") {
      return handleMessages(req, res, { stream: url.searchParams.get("stream") === "1" });
    }

    if (req.method === "POST" && url.pathname === "/engine/turn") {
      return handleEngineTurn(req, res);
    }

    if (req.method === "POST" && url.pathname === "/engine/interview") {
      return handleInterview(req, res);
    }

    if (req.method === "POST" && url.pathname === "/engine/scribe") {
      return handleScribe(req, res);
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

async function handleEngineTurn(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (err) {
    return json(res, 400, { error: err.message || "Invalid JSON body" });
  }

  const provider = resolveProvider();
  const stateBefore = normalizeState(body.state || {});
  const message = String(body.message || "").trim();
  if (message) {
    stateBefore.transcript.push({ role: "user", content: message, ts: Date.now() });
    stateBefore.session.turnCount += 1;
  }

  const system = buildSystemBlocks({ user: stateBefore.user, state: stateBefore });
  const messages = toMessages(stateBefore.transcript);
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

  const persist = TRACE_PERSIST || body.debug === true;

  if (!provider.configured) {
    const run = await writeRun({
      provider: provider.id,
      model,
      request: redactEngineRequest(request),
      stateBefore,
      stateAfter: stateBefore,
      error: `${provider.envKey} not set`
    }, { persist });
    return json(res, 503, run);
  }

  try {
    const providerResult = await provider.complete(request);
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
        const scribeModel = resolveModel({ role: "scribe", requestedModel: body.model || stateBefore.local?.model, provider });
        scribeResult = await runScribe(scribeView, {
          providerCall: (req) => provider.complete(req),
          model: scribeModel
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
    if (persist) {
      await persistTick(tick).catch(err => console.warn("Tick persist failed:", err.message));
    }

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
    }, { persist });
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
    }, { persist });
    return json(res, Number(err.status || 502), run);
  }
}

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
    writeSSE(res, "done", {
      text,
      provider: provider.id,
      model,
      stateAfter: { transcript: stateAfter.transcript, session: { turnCount: stateAfter.session.turnCount } }
    });
    res.end();
    if (persist) {
      await writeRun({
        provider: provider.id, model, mode: "interview",
        request: redactEngineRequest(request),
        stateBefore, stateAfter, text
      }, { persist }).catch(err => console.warn("Interview run persist failed:", err.message));
    }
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
      await persistTick(tick).catch(err => console.warn("Scribe tick persist failed:", err.message));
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

function redactEngineRequest(request) {
  return {
    model: request.model,
    system: request.system,
    messages: request.messages,
    max_tokens: request.maxTokens,
    temperature: request.temperature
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
