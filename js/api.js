// Thin wrapper around the Anthropic Messages API, called directly from the
// browser with the user's own key. Anthropic supports browser-direct calls
// when the `anthropic-dangerous-direct-browser-access: true` header is set.
//
// We do NOT route through any backend. The user's key stays on their device.

const ENDPOINT = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";

export async function callClaude({
  apiKey,
  model,
  system,
  messages,
  maxTokens = 1024,
  temperature = 0.6,
  signal
}) {
  if (!apiKey) throw new Error("No API key set. Add one in Settings, or use demo mode.");
  const body = {
    model: model || "claude-sonnet-4-6",
    max_tokens: maxTokens,
    temperature,
    system,
    messages
  };
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": API_VERSION,
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify(body),
    signal
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Anthropic API ${res.status}: ${t.slice(0, 300)}`);
  }
  const data = await res.json();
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
