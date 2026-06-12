// Thin wrapper around Paar's local model proxy.

export async function detectMode() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 700);
    const res = await fetchHealth(controller.signal);
    clearTimeout(timer);
    if (res?.ok) {
      const data = await res.json().catch(() => null);
      if (data?.local) {
        window.__paarMode = "local";
        window.__paarLocal = data;
        return "local";
      }
    }
  } catch (_) {}

  window.__paarMode = "demo";
  return window.__paarMode;
}

async function fetchHealth(signal) {
  for (const path of ["/__paar_health", "/health"]) {
    try {
      const res = await fetch(path, { method: "GET", signal });
      if (res.ok) return res;
    } catch (err) {
      if (err.name === "AbortError") throw err;
    }
  }
  return null;
}

export async function callClaude({
  model,
  system,
  messages,
  maxTokens = 1024,
  temperature = 0.6,
  onDelta,
  onReasoning,
  signal
}) {
  const mode = window.__paarMode || await detectMode();
  if (mode !== "local") {
    throw new Error("Local server is not running. Start `npm start` and reload Paar.");
  }

  const body = {
    model,
    max_tokens: maxTokens,
    temperature,
    system,
    messages
  };

  const stream = typeof onDelta === "function" && window.__paarLocal?.streaming;
  const res = await fetch(`/v1/messages${stream ? "?stream=1" : ""}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(stream ? { "accept": "text/event-stream" } : {})
    },
    body: JSON.stringify(body),
    signal
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    if (res.status === 503) {
      throw new Error("Local server is running but its model provider key is not configured.");
    }
    throw new Error(`Local model API ${res.status}: ${t.slice(0, 300)}`);
  }
  if (stream) return readMessageStream(res, { onDelta, onReasoning });
  return extractText(await res.json());
}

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

async function readMessageStream(res, { onDelta, onReasoning }) {
  if (!res.body) throw new Error("Streaming response did not include a readable body.");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let pendingError = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || "";
    for (const frame of frames) {
      const result = handleStreamFrame(frame, { onDelta, onReasoning });
      if (result.error) pendingError = result.error;
      if (result.text) fullText += result.text;
      if (result.done) return { text: result.doneText || fullText, raw: { streamed: true } };
    }
  }

  if (buffer.trim()) {
    const result = handleStreamFrame(buffer, { onDelta, onReasoning });
    if (result.error) pendingError = result.error;
    if (result.text) fullText += result.text;
    if (result.done) return { text: result.doneText || fullText, raw: { streamed: true } };
  }

  if (pendingError) throw new Error(pendingError);
  return { text: fullText.trim(), raw: { streamed: true } };
}

function handleStreamFrame(frame, { onDelta, onReasoning }) {
  const eventMatch = frame.match(/^event:\s*(.+)$/m);
  const event = eventMatch?.[1]?.trim() || "message";
  const dataText = frame
    .split(/\r?\n/)
    .filter(line => line.startsWith("data:"))
    .map(line => line.replace(/^data:\s*/, ""))
    .join("\n");
  if (!dataText) return {};

  let data = null;
  try {
    data = JSON.parse(dataText);
  } catch (_) {
    return {};
  }

  if (event === "delta") {
    const text = data.text || "";
    if (text) onDelta?.(text);
    return { text };
  }
  if (event === "reasoning") {
    const text = data.text || "";
    if (text) onReasoning?.(text);
    return {};
  }
  if (event === "done") return { done: true, doneText: data.text || "" };
  if (event === "error") return { error: data.message || "Model stream failed" };
  return {};
}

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

function extractText(data) {
  const text = (data?.content || [])
    .filter(b => b.type === "text")
    .map(b => b.text)
    .join("\n")
    .trim();
  return { text, raw: data };
}

// Convert our transcript entries to Anthropic's messages format.
// 'paar' maps to assistant; 'user' maps to user; 'system' is stripped.
// The Anthropic API requires the first message to be role=user, so we drop
// any leading assistant entries (our scripted opening turn).
export function toMessages(transcript) {
  const out = [];
  let seenUser = false;
  for (const e of transcript) {
    if (e.role === "user") { seenUser = true; out.push({ role: "user", content: e.content }); }
    else if (e.role === "paar" && seenUser) { out.push({ role: "assistant", content: e.raw || e.content }); }
  }
  // Collapse consecutive same-role messages (shouldn't normally happen but be safe).
  const collapsed = [];
  for (const m of out) {
    const last = collapsed[collapsed.length - 1];
    if (last && last.role === m.role) last.content += "\n\n" + m.content;
    else collapsed.push({ ...m });
  }
  return collapsed;
}
