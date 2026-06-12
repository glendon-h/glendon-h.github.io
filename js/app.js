// Main controller. Wires UI events to storage, API, graph, and artifacts.

import {
  loadState, getState, saveState,
  setLocalConfig, setUser, resetSession, wipeAll,
  addTranscript, recordMove, setCurrentFocus,
  upsertNode, addEdge, logHypothesis, proposeExperiment, addMemory,
  mergeInterviewResult, mergeScribeResult,
  exportJSON, importJSON
} from "./storage.js";
import { TRUNKS, trunkById, branchById } from "./taxonomy.js";
import { MOVES, moveById } from "./moves.js";
import { DEMO_SCRIPT } from "./paar.js";
import { callInterview, callScribe, detectMode } from "./api.js";
import { renderGraph, renderMiniGraph, graphSVGString } from "./graph.js";
import {
  generateNarrative, renderExperimentsList, renderHypothesisList,
  renderMemoryLog, renderNarrative, markdownToHTML
} from "./artifacts.js";

const els = {};
let demoMode = false;
let demoCursor = 0;
let sending = false;
let selectedNodeId = null;
let currentView = "welcome";
let streamDraft = "";
let reasoningDraft = "";
let scribeChain = Promise.resolve(); // serializes /engine/scribe calls across turns

// ── Boot ───────────────────────────────────────────
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

async function init() {
  cacheEls();
  loadState();
  await detectMode();
  bindNav();
  bindWelcome();
  bindInterview();
  bindGraph();
  bindArtifacts();
  bindSettings();
  hydrateSettingsForm();

  // Route: default to welcome
  const state = getState();
  const hasTranscript = state.transcript.length > 0;
  switchView(hasTranscript ? "interview" : "welcome");
  refreshAll();
  window.addEventListener("resize", debounce(() => {
    if (currentView === "graph") mountGraph();
    if (currentView === "interview") mountMiniGraph();
  }, 120));
}

function cacheEls() {
  els.main = document.getElementById("main");
  els.chat = document.getElementById("chat");
  els.chatForm = document.getElementById("chat-form");
  els.chatInput = document.getElementById("chat-input");
  els.chatStatus = document.getElementById("chat-status");
  els.miniGraph = document.getElementById("mini-graph");
  els.currentFocus = document.getElementById("current-focus");
  els.recentMoves = document.getElementById("recent-moves");
  els.metaTurns = document.getElementById("meta-turns");
  els.metaNodes = document.getElementById("meta-nodes");
  els.metaDemo = document.getElementById("meta-demo");
  els.metaCross = document.getElementById("meta-cross");
  els.graph = document.getElementById("graph");
  els.graphMode = document.getElementById("graph-mode");
  els.toggleCross = document.getElementById("toggle-crosslinks");
  els.toggleAspire = document.getElementById("toggle-aspirational");
  els.nodeDetail = document.getElementById("node-detail");
  els.narrativeOut = document.getElementById("narrative-out");
  els.memoryOut = document.getElementById("memory-out");
  els.experimentsOut = document.getElementById("experiments-out");
  els.hypothesesOut = document.getElementById("hypotheses-out");
  els.localForm = document.getElementById("local-form");
  els.localProviderInput = document.getElementById("local-provider-input");
  els.localModelInput = document.getElementById("local-model-input");
  els.localStreamReasoningInput = document.getElementById("local-stream-reasoning-input");
  els.localLogReasoningInput = document.getElementById("local-log-reasoning-input");
  els.localMinTokensInput = document.getElementById("local-min-tokens-input");
  els.localTimeoutInput = document.getElementById("local-timeout-input");
  els.localCommandOut = document.getElementById("local-command-out");
  els.apiModeBadge = document.getElementById("paar-mode-badge");
  els.apiStatus = document.getElementById("api-status");
  els.userForm = document.getElementById("user-form");
  els.userNameInput = document.getElementById("user-name-input");
  els.userStageInput = document.getElementById("user-stage-input");
  els.importFile = document.getElementById("import-file");
  els.toast = document.getElementById("toast");
}

// ── View routing ───────────────────────────────────

function switchView(name) {
  currentView = name;
  document.querySelectorAll(".view").forEach(v => {
    v.hidden = v.dataset.view !== name;
  });
  document.querySelectorAll(".navlink").forEach(n => {
    n.classList.toggle("active", n.dataset.view === name);
  });
  if (name === "graph") mountGraph();
  if (name === "interview") {
    ensureSessionStarted();
    renderTranscript();
    mountMiniGraph();
    refreshSidePanel();
  }
  if (name === "artifacts") refreshArtifacts();
}

function bindNav() {
  document.querySelectorAll(".navlink").forEach(n => {
    n.addEventListener("click", () => switchView(n.dataset.view));
  });
}

// ── Welcome ────────────────────────────────────────
function bindWelcome() {
  document.querySelectorAll("[data-action]").forEach(el => {
    el.addEventListener("click", (ev) => {
      const action = el.dataset.action;
      handleAction(action, ev, el);
    });
  });
}

function handleAction(action, ev, el) {
  switch (action) {
    case "start-session": {
      demoMode = window.__paarMode !== "local";
      if (demoMode) showToast("Local server not detected - starting in demo mode. Open Settings for the startup command.");
      switchView("interview");
      ensureSessionStarted();
      break;
    }
    case "go-settings": switchView("settings"); break;
    case "demo-mode":
      demoMode = true;
      switchView("interview");
      ensureSessionStarted();
      break;
    case "end-session":
      endSessionAndProduceArtifacts();
      break;
    case "reset-session":
      if (confirm("Reset this session? Graph, transcript, hypotheses, and experiments will be cleared. Local settings are kept.")) {
        resetSession();
        demoMode = false;
        demoCursor = 0;
        refreshAll();
        showToast("Session reset.");
      }
      break;
    case "go-graph": ev?.preventDefault?.(); switchView("graph"); break;
    case "regen-narrative": doGenerateNarrative(); break;
    case "copy-narrative": {
      const s = getState();
      if (s.narrative?.markdown) {
        navigator.clipboard?.writeText(s.narrative.markdown);
        showToast("Narrative copied.");
      } else {
        showToast("Generate a narrative first.");
      }
      break;
    }
    case "copy-local-command":
      ev?.preventDefault?.();
      navigator.clipboard?.writeText(buildLocalCommand(getState()));
      showToast("Startup command copied.");
      break;
    case "export-all": {
      download("paar-session.json", exportJSON(), "application/json");
      break;
    }
    case "wipe":
      if (confirm("Wipe everything including local preferences? This cannot be undone.")) {
        wipeAll();
        demoMode = false;
        demoCursor = 0;
        hydrateSettingsForm();
        refreshAll();
        switchView("welcome");
        showToast("All Paar data wiped.");
      }
      break;
    case "export-graph-json": {
      const s = getState();
      download("paar-graph.json", JSON.stringify(s.graph, null, 2), "application/json");
      break;
    }
    case "export-graph-svg": {
      const str = graphSVGString(els.graph);
      if (str) download("paar-graph.svg", str, "image/svg+xml");
      else showToast("Render the graph first.");
      break;
    }
  }
}

// ── Interview ──────────────────────────────────────

function bindInterview() {
  els.chatForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const text = els.chatInput.value.trim();
    if (!text || sending) return;
    els.chatInput.value = "";
    await handleUserTurn(text);
  });
  els.chatInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
      els.chatForm.requestSubmit();
    }
  });
}

function ensureSessionStarted() {
  const s = getState();
  if (s.session.startedAt && s.transcript.length > 0) return;
  s.session.startedAt = Date.now();
  s.session.opened = true;
  saveState();
  // Fire opening paar turn
  paarSays(
    s.user.stage === "junior"
      ? "Let's calibrate. You're early in your career. Tell me: what are the two or three strongest claims you'd make about yourself at work — not the polished version for a recruiter, the real one."
      : "Let's calibrate. Tell me the two or three strongest claims you'd make about yourself at work — not your resume's version, yours.",
    [{ op: "memory", text: "Opening calibration turn." }]
  );
  renderTranscript();
  refreshSidePanel();
}

async function handleUserTurn(text) {
  sending = true;
  // Snapshot the pre-turn state for the live path BEFORE we optimistically
  // append the user message. The server appends the user message
  // authoritatively, so the state we send must not already contain it — else
  // the merged transcript and turnCount would double.
  const preTurnState = JSON.parse(JSON.stringify(getState()));
  addTranscript({ role: "user", content: text });
  renderTranscript();
  refreshSidePanel();
  showTyping(true);

  try {
    if (demoMode || window.__paarMode !== "local") {
      demoMode = true;
      const { reply, ops } = await demoTurn();
      applyOps(ops || []);
      paarSays(reply, ops || []);
      renderTranscript();
      refreshSidePanel();
    } else {
      await liveTurn(text, preTurnState);
    }
  } catch (err) {
    console.error(err);
    paarSays(modelErrorMessage(err), []);
    renderTranscript();
    if (els.chatStatus) els.chatStatus.textContent = "";
  } finally {
    showTyping(false);
    sending = false;
  }
}

async function liveTurn(userText, stateToSend) {
  resetStreamDraft();
  els.chatStatus.textContent = "Thinking…";

  // Phase 1: interviewer (hot path) — render the reply the moment it returns.
  // We pass the PRE-turn state plus the user message; the server appends the
  // user message + paar reply and returns the authoritative interviewer slices.
  const result = await callInterview({
    model: stateToSend.local?.model,
    message: userText,
    state: stateToSend,
    onDelta: appendStreamDelta,
    onReasoning: appendReasoningDelta
  });
  els.chatStatus.textContent = "";
  mergeInterviewResult(result.stateAfter);
  captureReasoningTrace({ visibleText: result.text, rawText: result.text, opsCount: 0 });
  renderTranscript();
  refreshSidePanel();

  // Phase 2: scribe (background) — serialized so a later turn's scribe never
  // races ahead of an earlier one and forks the graph.
  const exchange = { user: userText, paar: result.text };
  // Live singleton reference (not a clone): the scribe should send the freshest
  // graph. Safe because interview turns are serial, the scribe chain is serial,
  // and `exchange` below is snapshotted by value — so the scribe annotates the
  // right exchange regardless of how far the transcript has advanced.
  const stateForScribe = getState();
  scribeChain = scribeChain.then(async () => {
    try {
      const scribe = await callScribe({ model: stateForScribe.local?.model, exchange, state: stateForScribe });
      mergeScribeResult(scribe.stateAfter);
      refreshSidePanel();
      if (scribe.sessionComplete) onSessionComplete();
    } catch (err) {
      console.warn("Scribe phase failed (graph not updated this turn):", err);
    }
  });
}

function onSessionComplete() {
  if (els.chatStatus) els.chatStatus.textContent = "Session wrapped — artifacts ready.";
}

async function demoTurn() {
  // Simulated latency so the UI still feels paced.
  await new Promise(r => setTimeout(r, 550));
  const step = DEMO_SCRIPT[Math.min(demoCursor, DEMO_SCRIPT.length - 1)];
  demoCursor += 1;
  return { reply: step.paar, ops: step.ops || [] };
}

function paarSays(text, ops) {
  // Store the raw (with ops block) only if ops non-empty, for faithful API replay.
  const raw = ops && ops.length
    ? `${text}\n\n\`\`\`json-ops\n${JSON.stringify(ops, null, 2)}\n\`\`\``
    : text;
  addTranscript({ role: "paar", content: text, raw });
}

function showTyping(on) {
  els.chatStatus.textContent = on ? "Paar is thinking…" : "";
  let existing = els.chat.querySelector(".msg.typing");
  if (on && !existing) {
    const div = document.createElement("div");
    div.className = "msg paar typing";
    div.innerHTML = `<div class="bubble">…</div><div class="meta"><span class="who">Paar</span></div>`;
    div.innerHTML = `
      <details class="reasoning-stream" hidden>
        <summary>Reasoning trace</summary>
        <pre></pre>
      </details>
      <div class="bubble">...</div>
      <div class="meta"><span class="who">Paar</span></div>`;
    els.chat.appendChild(div);
    els.chat.scrollTop = els.chat.scrollHeight;
  } else if (!on && existing) {
    existing.remove();
  }
}

function resetStreamDraft() {
  streamDraft = "";
  reasoningDraft = "";
  window.__paarLastReasoningTrace = "";
  window.__paarReasoningTraces = window.__paarReasoningTraces || [];
  updateTypingBubble("...");
  updateReasoningTrace("");
}

function appendStreamDelta(text) {
  streamDraft += text;
  const visible = visibleDraft(streamDraft);
  updateTypingBubble(visible || "...");
}

function appendReasoningDelta(text) {
  reasoningDraft += text;
  window.__paarLastReasoningTrace = reasoningDraft;
  updateReasoningTrace(reasoningDraft);
}

function captureReasoningTrace({ visibleText, rawText, opsCount }) {
  if (!reasoningDraft) return;
  const entry = {
    ts: new Date().toISOString(),
    provider: window.__paarLocal?.provider || "local",
    model: window.__paarLocal?.model || "",
    reasoning: reasoningDraft,
    visibleText,
    rawText,
    opsCount
  };
  window.__paarLastReasoningTrace = reasoningDraft;
  window.__paarReasoningTraces = window.__paarReasoningTraces || [];
  window.__paarReasoningTraces.push(entry);
  console.debug("Paar reasoning trace", entry);
}

function updateTypingBubble(text) {
  const bubble = els.chat.querySelector(".msg.typing .bubble");
  if (!bubble) return;
  bubble.textContent = text;
  els.chat.scrollTop = els.chat.scrollHeight;
}

function updateReasoningTrace(text) {
  const details = els.chat.querySelector(".msg.typing .reasoning-stream");
  const pre = details?.querySelector("pre");
  if (!details || !pre) return;
  details.hidden = !text;
  pre.textContent = text;
}

function visibleDraft(text) {
  const fenceStart = text.indexOf("```json-ops");
  return (fenceStart >= 0 ? text.slice(0, fenceStart) : text).trim();
}

function renderTranscript() {
  const state = getState();
  els.chat.innerHTML = "";
  for (const e of state.transcript) {
    if (e.role === "system") continue;
    const who = e.role === "paar" ? "Paar" : (state.user.displayName || "You");
    const div = document.createElement("div");
    div.className = `msg ${e.role}`;
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = e.content;
    const meta = document.createElement("div");
    meta.className = "meta";
    const whoSpan = document.createElement("span");
    whoSpan.className = "who";
    whoSpan.textContent = who;
    meta.appendChild(whoSpan);
    if (e.ts) {
      const t = document.createElement("span");
      t.textContent = new Date(e.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      meta.appendChild(t);
    }
    div.appendChild(bubble);
    div.appendChild(meta);
    els.chat.appendChild(div);
  }
  els.chat.scrollTop = els.chat.scrollHeight;
}

function refreshSidePanel() {
  const s = getState();
  els.metaTurns.textContent = s.session.turnCount;
  els.metaNodes.textContent = s.graph.nodes.length;
  els.metaDemo.textContent = s.graph.nodes.filter(n => n.confidence === "demonstrated").length;
  els.metaCross.textContent = s.graph.edges.filter(e => (e.kind || "cross") === "cross").length;

  const f = s.session.currentFocus;
  if (f) {
    const t = trunkById(f.trunk);
    const b = f.branch ? branchById(f.branch)?.branch : null;
    els.currentFocus.classList.remove("muted");
    els.currentFocus.textContent = `${t?.label || f.trunk}${b ? " · " + b.label : ""}${f.nodeId ? "  ↦ " + f.nodeId : ""}`;
  } else {
    els.currentFocus.classList.add("muted");
    els.currentFocus.textContent = "No focus yet.";
  }

  els.recentMoves.innerHTML = "";
  const recent = s.session.moveHistory.slice(-6).reverse();
  for (const mv of recent) {
    const li = document.createElement("li");
    const m = moveById(mv.id);
    li.innerHTML = `<span class="move-name">${m?.name || mv.id}</span> · ${mv.trunk || "—"}`;
    els.recentMoves.appendChild(li);
  }
  mountMiniGraph();
}

function mountMiniGraph() {
  if (!els.miniGraph) return;
  renderMiniGraph(els.miniGraph, getState());
}

// ── Applying ops from the model ────────────────────
function applyOps(ops) {
  if (!Array.isArray(ops)) return;
  for (const op of ops) {
    try {
      switch (op.op) {
        case "focus":
          setCurrentFocus({ trunk: op.trunk, branch: op.branch || null, nodeId: op.nodeId || null });
          break;
        case "upsertNode":
          if (op.node?.id && op.node?.trunk && op.node?.label) upsertNode(op.node);
          break;
        case "addEdge":
          if (op.edge?.source && op.edge?.target) addEdge(op.edge);
          break;
        case "move":
          if (op.id) recordMove({ id: op.id, trunk: op.trunk, branch: op.branch });
          break;
        case "logHypothesis":
          if (op.hypothesis?.text) logHypothesis(op.hypothesis);
          break;
        case "proposeExperiment":
          if (op.experiment?.text) proposeExperiment(op.experiment);
          break;
        case "memory":
          if (op.text) addMemory({ text: op.text });
          break;
        default:
          console.warn("Unknown op:", op);
      }
    } catch (e) {
      console.warn("Failed to apply op:", op, e);
    }
  }
}

// ── End of session → artifacts ─────────────────────
async function endSessionAndProduceArtifacts() {
  const s = getState();
  if (s.transcript.length === 0) {
    showToast("Nothing to produce yet. Talk to Paar first.");
    return;
  }
  switchView("artifacts");
  await doGenerateNarrative();
}

async function doGenerateNarrative() {
  try {
    els.narrativeOut.innerHTML = '<p class="muted">Generating…</p>';
    await generateNarrative({ onStatus: (t) => { els.narrativeOut.innerHTML = `<p class="muted">${t}</p>`; }});
  } catch (err) {
    console.error(err);
    els.narrativeOut.innerHTML = `<p class="muted">Couldn't generate: ${err.message || err}</p>`;
  }
  refreshArtifacts();
}

// ── Graph view ─────────────────────────────────────
function bindGraph() {
  els.graphMode?.addEventListener("change", mountGraph);
  els.toggleCross?.addEventListener("change", mountGraph);
  els.toggleAspire?.addEventListener("change", mountGraph);
}

function mountGraph() {
  if (!window.d3) {
    els.graph.innerHTML = '<p class="muted" style="padding:16px">Loading graph library…</p>';
    setTimeout(mountGraph, 120);
    return;
  }
  const s = getState();
  renderGraph(els.graph, s, {
    mode: els.graphMode.value,
    includeCross: els.toggleCross.checked,
    includeAspirational: els.toggleAspire.checked,
    onSelect: showNodeDetail
  });
  if (selectedNodeId) {
    const n = s.graph.nodes.find(x => x.id === selectedNodeId);
    if (n) showNodeDetail(n);
  }
}

function showNodeDetail(d) {
  selectedNodeId = d.id;
  const s = getState();
  const node = s.graph.nodes.find(n => n.id === d.id);
  const trunk = trunkById(d.trunk);

  if (!node && d.kind === "trunk") {
    els.nodeDetail.innerHTML = `
      <h3>${escape(trunk?.label || d.label)}</h3>
      <p class="muted">${escape(trunk?.blurb || "")}</p>
      <p class="muted">No probed leaves in this trunk yet.</p>`;
    return;
  }
  if (!node && d.kind === "branch") {
    const leaves = s.graph.nodes.filter(n => n.branch === d.id);
    els.nodeDetail.innerHTML = `
      <h3>${escape(d.label)}</h3>
      <p class="muted">Major branch under ${escape(trunk?.label || "")}.</p>
      <h4>Leaves (${leaves.length})</h4>
      <ul>${leaves.map(l => `<li>${escape(l.label)} — <span class="muted">${escape(l.confidence)}</span></li>`).join("") || "<li class='muted'>None yet.</li>"}</ul>`;
    return;
  }
  if (!node) {
    els.nodeDetail.innerHTML = `<h3>${escape(d.label)}</h3>`;
    return;
  }

  const branch = node.branch ? branchById(node.branch)?.branch : null;
  const cIdKey = node.confidence === "needs_evidence" ? "needs" :
                 node.confidence === "low" ? "low" :
                 node.confidence === "inferred" ? "inferred" :
                 node.confidence === "demonstrated" ? "demonstrated" : "aspirational";

  const crossLinks = s.graph.edges.filter(e => e.source === node.id || e.target === node.id);

  els.nodeDetail.innerHTML = `
    <h3>${escape(node.label)}</h3>
    <p>
      <span class="pill ${cIdKey}">${escape(confidenceText(node.confidence))}</span>
      <span class="pill">${escape(trunk?.label || node.trunk)}</span>
      ${branch ? `<span class="pill">${escape(branch.label)}</span>` : ""}
      ${node.isAspirational ? `<span class="pill aspirational">aspirational</span>` : ""}
    </p>
    <h4>Demonstrated instance</h4>
    <ul>${(node.legs?.demonstrated || []).map(x => `<li>${escape(x)}</li>`).join("") || "<li class='muted'>None extracted.</li>"}</ul>
    <h4>Honest limitation</h4>
    <ul>${(node.legs?.limitation || []).map(x => `<li>${escape(x)}</li>`).join("") || "<li class='muted'>None extracted.</li>"}</ul>
    <h4>External reference point</h4>
    <ul>${(node.legs?.external || []).map(x => `<li>${escape(x)}</li>`).join("") || "<li class='muted'>None extracted.</li>"}</ul>
    <h4>Cross-links</h4>
    <ul>${crossLinks.length ? crossLinks.map(e => {
      const otherId = e.source === node.id ? e.target : e.source;
      const other = s.graph.nodes.find(n => n.id === otherId);
      return `<li>${escape(other?.label || otherId)}${e.note ? ` — <span class="muted">${escape(e.note)}</span>` : ""}</li>`;
    }).join("") : "<li class='muted'>None yet.</li>"}</ul>
    <h4>Evidence source</h4>
    <p class="muted">${(node.evidenceSources || ["interview"]).join(", ")}</p>
  `;
}

function confidenceText(c) {
  return {
    demonstrated: "demonstrated · 3 legs",
    inferred: "inferred · 2 legs",
    low: "low confidence · 1 leg",
    needs_evidence: "needs more evidence",
    aspirational: "aspirational"
  }[c] || c;
}

// ── Artifacts view ─────────────────────────────────
function bindArtifacts() {
  // Bound generically via handleAction (data-action buttons).
}
function refreshArtifacts() {
  const s = getState();
  renderExperimentsList(els.experimentsOut, s);
  renderHypothesisList(els.hypothesesOut, s);
  renderMemoryLog(els.memoryOut, s);
  if (s.narrative?.markdown) renderNarrative(els.narrativeOut, s);
}

// ── Settings ───────────────────────────────────────
function bindSettings() {
  els.localForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const config = readLocalConfigForm();
    setLocalConfig(config);
    hydrateSettingsForm();
    showToast("Local startup preferences saved.");
  });
  els.userForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    setUser({
      displayName: els.userNameInput.value.trim(),
      stage: els.userStageInput.value
    });
    showToast("Profile saved.");
    refreshSidePanel();
  });
  els.importFile.addEventListener("change", async (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    try {
      const text = await f.text();
      importJSON(text);
      hydrateSettingsForm();
      refreshAll();
      showToast("Session imported.");
    } catch (err) {
      showToast("Import failed: " + err.message);
    }
    ev.target.value = "";
  });
}

function hydrateSettingsForm() {
  const s = getState();
  const mode = window.__paarMode || "demo";
  const config = s.local || {};
  els.localProviderInput.value = config.provider || "opencode-go";
  els.localModelInput.value = config.model || "glm-5.1";
  els.localStreamReasoningInput.checked = !!config.streamReasoning;
  els.localLogReasoningInput.checked = !!config.logReasoning;
  els.localMinTokensInput.value = config.minOutputTokens || 5000;
  els.localTimeoutInput.value = config.timeoutMs || 60000;
  if (els.localCommandOut) els.localCommandOut.textContent = buildLocalCommand(s);
  renderModeUI(mode, s);
  els.userNameInput.value = s.user.displayName || "";
  els.userStageInput.value = s.user.stage || "mid";
}

function readLocalConfigForm() {
  return {
    provider: els.localProviderInput.value,
    model: els.localModelInput.value.trim() || "glm-5.1",
    streamReasoning: els.localStreamReasoningInput.checked,
    logReasoning: els.localLogReasoningInput.checked,
    minOutputTokens: Number(els.localMinTokensInput.value || 5000),
    timeoutMs: Number(els.localTimeoutInput.value || 60000)
  };
}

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

function modelErrorMessage(err) {
  const detail = err?.message || String(err);
  if (window.__paarMode === "local") {
    return "I couldn't reach the local model provider. Check the terminal running `npm start` and confirm the provider key/model are configured.\n\nError: " + detail;
  }
  return "I couldn't reach the local server. Start `npm start`, then reload Paar.\n\nError: " + detail;
}

function renderModeUI(mode, state) {
  if (els.apiModeBadge) {
    const label = mode === "local" ? "LOCAL" : "DEMO";
    els.apiModeBadge.textContent = label;
    els.apiModeBadge.className = `mode-badge ${mode === "local" ? "local" : "demo"}`;
  }
  const local = window.__paarLocal || {};
  const providerLabel = local.provider === "opencode-go"
    ? `OpenCode Go (${local.model || "server model"})`
    : "no local server";
  const desiredModel = state.local?.model || "glm-5.1";
  els.apiStatus.textContent = mode === "local"
    ? `Running locally through ${providerLabel}. Restart the server to change models.`
    : `Local server not detected. Saved preference: ${desiredModel}. Use the startup command below, then reload.`;
}
function refreshAll() {
  const s = getState();
  els.metaTurns && (els.metaTurns.textContent = s.session.turnCount);
  els.metaNodes && (els.metaNodes.textContent = s.graph.nodes.length);
  els.metaDemo && (els.metaDemo.textContent = s.graph.nodes.filter(n => n.confidence === "demonstrated").length);
  els.metaCross && (els.metaCross.textContent = s.graph.edges.length);
  if (currentView === "interview") { renderTranscript(); refreshSidePanel(); }
  if (currentView === "graph") mountGraph();
  if (currentView === "artifacts") refreshArtifacts();
}

// ── Utilities ──────────────────────────────────────
function showToast(msg, ms = 2200) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { els.toast.hidden = true; }, ms);
}
function escape(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
function download(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
