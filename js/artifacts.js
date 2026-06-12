// The five output artifacts.
// 1. Skill graph — rendered by graph.js.
// 2. Written narrative — generated via the local model server (or a template fallback).
// 3. Interviewer's memory & notes — rendered from state.memory + transcript summary.
// 4. Experiments & probes — rendered from state.experiments.
// 5. Hypothesis log — rendered from state.hypotheses.

import { callClaude } from "./api.js";
import { TRUNKS, trunkById, branchById } from "./taxonomy.js";
import { moveById } from "./moves.js";
import { getState, setNarrative } from "./storage.js";

// ── 2. Narrative ───────────────────────────────────

export async function generateNarrative({ onStatus } = {}) {
  const s = getState();
  const { user, graph, transcript, hypotheses } = s;
  const summary = buildGraphSummary(graph);
  const transcriptDigest = transcript.slice(-40).map(e =>
    `${e.role === "paar" ? "Paar" : e.role === "user" ? "User" : "Sys"}: ${(e.content || "").slice(0, 400)}`
  ).join("\n");

  const stage = user?.stage === "junior" ? "junior" : "mid-career";
  const name = user?.displayName || "This person";

  // No local server -> template fallback. Still produces something real.
  if (window.__paarMode !== "local") {
    const md = templateNarrative({ name, stage, summary, hypotheses });
    setNarrative(md);
    return md;
  }

  onStatus?.("Generating narrative…");
  const system =
`You are writing the "Written Narrative" output artifact for Paar, a Socratic
expertise-mapping tool.

You are writing ABOUT the user (third person, their name or "they"). The
reader is the user themselves. Tone: sobering, specific, precise. You are
allowed to name tensions. You are not allowed to flatter or reassure.

Structure (markdown):
- An opening paragraph naming the shape of this person as a combinatorial
  bundle — not a role. Lead with the cross-cutting pattern, not the
  strongest single trunk.
- One short section per well-probed trunk (skip trunks with no leaves).
  Name the specific leaf nodes and the confidence tier, but do so in prose.
- A paragraph on cross-links — where the combinatorial value lives.
- A paragraph on what's *unresolved*: tensions, refusals, avoidances. This
  is the most important section.
- A closing two-sentence observation. No advice. No pep talk.

Length: 350–550 words. No bullet lists inside sections unless absolutely
needed. Use the person's own language where it appeared in the transcript.`;

  const userMsg =
`STAGE: ${stage}
NAME: ${name}

GRAPH SUMMARY:
${summary}

HYPOTHESIS LOG:
${hypotheses.map(h => `- [${h.type}] ${h.text}${h.evidence ? ` (${h.evidence})` : ""}`).join("\n") || "(none)"}

RECENT TRANSCRIPT DIGEST (truncated):
${transcriptDigest}

Write the narrative now. Markdown only.`;

  const { text } = await callClaude({
    model: s.local?.model,
    system, messages: [{ role: "user", content: userMsg }],
    maxTokens: 1400, temperature: 0.4
  });
  setNarrative(text);
  return text;
}

function templateNarrative({ name, stage, summary, hypotheses }) {
  return `## ${name} — ${stage} articulation

This narrative is a template fallback because the local model server is not
connected. Paar usually generates this as continuous prose. What follows is a
structured shape pulled directly from the graph.

### Bundle shape

${summary || "(No nodes recorded yet. Run the interview first.)"}

### Unresolved

${hypotheses.length
  ? hypotheses.map(h => `- **[${h.type}]** ${h.text}${h.evidence ? ` — _${h.evidence}_` : ""}`).join("\n")
  : "_(No hypotheses logged yet.)_"}

### Next

Start the local model server from Settings to get the prose version. The
template above is intentionally bare. The sobering move of the narrative is the
prose itself.`;
}

// ── Graph summary used in prompts and the template ──

export function buildGraphSummary(graph) {
  const rows = [];
  for (const t of TRUNKS) {
    const leaves = graph.nodes.filter(n => n.trunk === t.id);
    if (leaves.length === 0) continue;
    rows.push(`**${t.label}:**`);
    for (const n of leaves) {
      const br = n.branch ? branchById(n.branch)?.branch?.label : null;
      rows.push(`- ${n.label}${br ? ` _(${br})_` : ""} — ${confidenceLabel(n.confidence)}${legsDetail(n)}`);
    }
  }
  const edges = graph.edges.filter(e => e.kind === "cross");
  if (edges.length) {
    rows.push("\n**Cross-links:**");
    for (const e of edges) {
      const a = graph.nodes.find(n => n.id === e.source) || { label: e.source };
      const b = graph.nodes.find(n => n.id === e.target) || { label: e.target };
      rows.push(`- ${a.label} ↔ ${b.label}${e.note ? ` — ${e.note}` : ""}`);
    }
  }
  return rows.join("\n");
}

function confidenceLabel(c) {
  return {
    demonstrated: "demonstrated (3 legs)",
    inferred: "inferred (2 legs)",
    low: "low confidence (1 leg)",
    needs_evidence: "needs more evidence",
    aspirational: "aspirational"
  }[c] || c;
}

function legsDetail(n) {
  if (!n.legs) return "";
  const parts = [];
  if (n.legs.demonstrated?.length) parts.push(`instance: "${n.legs.demonstrated[0]}"`);
  if (n.legs.limitation?.length)   parts.push(`limit: "${n.legs.limitation[0]}"`);
  if (n.legs.external?.length)     parts.push(`ref: "${n.legs.external[0]}"`);
  return parts.length ? ` — ${parts.join("; ")}` : "";
}

// ── Rendering helpers for artifacts view ──

export function renderExperimentsList(ul, state) {
  ul.innerHTML = "";
  if (state.experiments.length === 0) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = "No experiments proposed yet. Paar will surface these as the interview progresses.";
    ul.appendChild(li);
    return;
  }
  for (const e of state.experiments) {
    const li = document.createElement("li");
    const t = document.createElement("span");
    t.className = "target";
    t.textContent = e.targetNodeId ? `→ ${e.targetNodeId}` : "→ general";
    const body = document.createElement("span");
    body.textContent = e.text;
    li.appendChild(t);
    li.appendChild(body);
    ul.appendChild(li);
  }
}

export function renderHypothesisList(ul, state) {
  ul.innerHTML = "";
  if (state.hypotheses.length === 0) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = "No hypotheses logged yet.";
    ul.appendChild(li);
    return;
  }
  for (const h of state.hypotheses) {
    const li = document.createElement("li");
    const t = document.createElement("span");
    t.className = "type " + (h.type || "suspicion");
    t.textContent = h.type || "suspicion";
    const body = document.createElement("span");
    body.innerHTML = escapeHTML(h.text) + (h.evidence ? ` <span class="muted">— ${escapeHTML(h.evidence)}</span>` : "");
    li.appendChild(t);
    li.appendChild(body);
    ul.appendChild(li);
  }
}

export function renderMemoryLog(container, state) {
  container.innerHTML = "";
  const entries = [];
  for (const m of state.memory) {
    entries.push({ ts: m.ts, text: `NOTE · ${m.text}` });
  }
  for (const mv of state.session.moveHistory.slice(-40)) {
    const label = moveById(mv.id)?.name || mv.id;
    entries.push({ ts: mv.ts, text: `MOVE · ${label}${mv.trunk ? ` on ${mv.trunk}` : ""}${mv.branch ? `/${mv.branch}` : ""}` });
  }
  entries.sort((a, b) => a.ts - b.ts);
  if (entries.length === 0) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Paar's memory will populate as you talk.";
    container.appendChild(p);
    return;
  }
  for (const e of entries) {
    const div = document.createElement("div");
    div.className = "mem-entry";
    const t = document.createElement("span");
    t.className = "t";
    t.textContent = new Date(e.ts).toLocaleString();
    div.appendChild(t);
    div.appendChild(document.createTextNode(" · " + e.text));
    container.appendChild(div);
  }
}

export function renderNarrative(container, state) {
  if (!state.narrative?.markdown) return; // keep placeholder
  container.innerHTML = markdownToHTML(state.narrative.markdown);
  const ts = document.createElement("p");
  ts.className = "muted footnote";
  ts.textContent = `Generated ${new Date(state.narrative.generatedAt).toLocaleString()}.`;
  container.appendChild(ts);
}

// Minimal markdown → HTML. We control the markdown emitted, so this is fine.
export function markdownToHTML(md) {
  const esc = s => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const lines = md.split(/\r?\n/);
  const out = [];
  let inList = false;
  for (const raw of lines) {
    const l = raw.trimEnd();
    if (/^###\s+/.test(l)) { if (inList) { out.push("</ul>"); inList = false; } out.push(`<h3>${inline(esc(l.replace(/^###\s+/, "")))}</h3>`); continue; }
    if (/^##\s+/.test(l))  { if (inList) { out.push("</ul>"); inList = false; } out.push(`<h3>${inline(esc(l.replace(/^##\s+/, "")))}</h3>`); continue; }
    if (/^#\s+/.test(l))   { if (inList) { out.push("</ul>"); inList = false; } out.push(`<h2>${inline(esc(l.replace(/^#\s+/, "")))}</h2>`); continue; }
    if (/^\s*-\s+/.test(l)) {
      if (!inList) { out.push("<ul>"); inList = true; }
      out.push(`<li>${inline(esc(l.replace(/^\s*-\s+/, "")))}</li>`);
      continue;
    }
    if (inList) { out.push("</ul>"); inList = false; }
    if (l.trim() === "") { out.push(""); continue; }
    out.push(`<p>${inline(esc(l))}</p>`);
  }
  if (inList) out.push("</ul>");
  return out.join("\n");
}

function inline(s) {
  return s
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/_([^_]+)_/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
