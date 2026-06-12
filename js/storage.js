// Persistent state. Everything lives in localStorage under a single key.
// Multi-session continuity is the whole point of the memory artifact, so the
// shape is stable and versioned.

const KEY = "paar.v1";
const SCHEMA_VERSION = 1;

function defaultState() {
  return {
    version: SCHEMA_VERSION,
    user: { displayName: "", stage: "mid" },
    local: {
      provider: "anthropic",
      model: "",
      streamReasoning: true,
      logReasoning: true,
      minOutputTokens: 5000,
      timeoutMs: 60000
    },
    session: {
      startedAt: null,
      lastSeenAt: null,
      turnCount: 0,
      currentFocus: null,   // { trunk, branch, nodeId }
      moveHistory: [],      // [{ id, ts, trunk, branch }]
      opened: false
    },
    graph: {
      nodes: [],            // { id, label, kind, trunk, branch, confidence,
                            //   legs: { demonstrated:[], limitation:[], external:[] },
                            //   evidenceSources: [], isAspirational, ts }
      edges: []             // { id, source, target, kind: 'parent'|'cross', note }
    },
    transcript: [],         // { role: 'user'|'paar'|'system', content, ts, move, nodeRef }
    hypotheses: [],         // { id, type, text, evidence, ts }
    experiments: [],        // { id, text, targetNodeId, status, ts }
    narrative: null,        // { markdown, generatedAt }
    memory: []              // running interviewer notes: { ts, text, nodeRef }
  };
}

let _state = null;

export function loadState() {
  if (_state) return _state;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) { _state = defaultState(); return _state; }
    const parsed = JSON.parse(raw);
    if (!parsed.version || parsed.version > SCHEMA_VERSION) {
      _state = defaultState();
    } else {
      _state = { ...defaultState(), ...parsed };
      // shallow-merge nested objects we care about
      _state.user = { ...defaultState().user, ...(parsed.user || {}) };
      _state.local = { ...defaultState().local, ...(parsed.local || {}) };
      _state.session = { ...defaultState().session, ...(parsed.session || {}) };
      _state.graph = { ...defaultState().graph, ...(parsed.graph || {}) };
      // purge legacy pre-proxy api key field carried over from old blobs
      if ("api" in _state) {
        delete _state.api;
        saveState();
      }
    }
  } catch {
    _state = defaultState();
  }
  return _state;
}

export function saveState() {
  if (!_state) return;
  _state.session.lastSeenAt = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(_state)); } catch {}
}

export function getState() { return loadState(); }

export function resetSession() {
  const s = loadState();
  s.session = defaultState().session;
  s.graph = defaultState().graph;
  s.transcript = [];
  s.hypotheses = [];
  s.experiments = [];
  s.narrative = null;
  s.memory = [];
  saveState();
}

export function wipeAll() {
  localStorage.removeItem(KEY);
  _state = defaultState();
}

export function exportJSON() {
  return JSON.stringify(loadState(), null, 2);
}

export function importJSON(str) {
  const parsed = JSON.parse(str);
  if (!parsed.version) throw new Error("Invalid Paar export — missing version.");
  _state = { ...defaultState(), ...parsed };
  delete _state.api;
  saveState();
  return _state;
}

// ── Mutators ───────────────────────────────────────

export function setLocalConfig(config) {
  const s = loadState();
  s.local = { ...s.local, ...config };
  saveState();
}

export function setUser({ displayName, stage }) {
  const s = loadState();
  if (displayName !== undefined) s.user.displayName = displayName;
  if (stage !== undefined) s.user.stage = stage;
  saveState();
}

export function addTranscript(entry) {
  const s = loadState();
  s.transcript.push({ ts: Date.now(), ...entry });
  if (entry.role === "user") s.session.turnCount += 1;
  saveState();
}

export function recordMove({ id, trunk, branch }) {
  const s = loadState();
  s.session.moveHistory.push({ id, trunk, branch, ts: Date.now() });
  // cap history to avoid unbounded growth
  if (s.session.moveHistory.length > 200) {
    s.session.moveHistory = s.session.moveHistory.slice(-200);
  }
  saveState();
}

export function setCurrentFocus(focus) {
  const s = loadState();
  s.session.currentFocus = focus;
  saveState();
}

export function upsertNode(node) {
  const s = loadState();
  const existing = s.graph.nodes.find(n => n.id === node.id);
  if (existing) {
    // merge, preserve legs
    const merged = {
      ...existing,
      ...node,
      legs: {
        demonstrated: mergeLegs(existing.legs?.demonstrated, node.legs?.demonstrated),
        limitation: mergeLegs(existing.legs?.limitation, node.legs?.limitation),
        external: mergeLegs(existing.legs?.external, node.legs?.external)
      },
      evidenceSources: uniqueArr([
        ...(existing.evidenceSources || []),
        ...(node.evidenceSources || [])
      ]),
      ts: Date.now()
    };
    merged.confidence = confidenceFromLegs(merged);
    Object.assign(existing, merged);
  } else {
    const n = {
      id: node.id,
      label: node.label,
      kind: node.kind || "leaf",
      trunk: node.trunk,
      branch: node.branch || null,
      isAspirational: !!node.isAspirational,
      legs: {
        demonstrated: node.legs?.demonstrated || [],
        limitation: node.legs?.limitation || [],
        external: node.legs?.external || []
      },
      evidenceSources: node.evidenceSources || ["interview"],
      ts: Date.now()
    };
    n.confidence = confidenceFromLegs(n);
    s.graph.nodes.push(n);
  }
  saveState();
}

export function addEdge(edge) {
  const s = loadState();
  const id = edge.id || `${edge.source}->${edge.target}:${edge.kind || "cross"}`;
  if (s.graph.edges.find(e => e.id === id)) return;
  s.graph.edges.push({ id, kind: "cross", ...edge });
  saveState();
}

export function logHypothesis(h) {
  const s = loadState();
  s.hypotheses.push({
    id: h.id || crypto.randomUUID(),
    type: h.type || "suspicion",
    text: h.text,
    evidence: h.evidence || "",
    ts: Date.now()
  });
  saveState();
}

export function proposeExperiment(e) {
  const s = loadState();
  s.experiments.push({
    id: e.id || crypto.randomUUID(),
    text: e.text,
    targetNodeId: e.targetNodeId || null,
    status: e.status || "proposed",
    ts: Date.now()
  });
  saveState();
}

export function addMemory(entry) {
  const s = loadState();
  s.memory.push({ ts: Date.now(), ...entry });
  saveState();
}

// Merge the interviewer-owned slices (transcript, session.turnCount) from a
// /engine/interview result into the current state, preserving everything else.
export function mergeInterviewResult(stateAfter) {
  const s = loadState();
  if (stateAfter?.transcript) s.transcript = stateAfter.transcript;
  if (stateAfter?.session && typeof stateAfter.session.turnCount === "number") {
    s.session.turnCount = stateAfter.session.turnCount;
  }
  saveState();
  return s;
}

// Merge the Scribe-owned slices from a /engine/scribe result. Touches only the
// Scribe's fields, so a late/stale response can never clobber transcript/turnCount.
export function mergeScribeResult(stateAfter) {
  const s = loadState();
  if (stateAfter?.graph) s.graph = stateAfter.graph;
  if (stateAfter?.hypotheses) s.hypotheses = stateAfter.hypotheses;
  if (stateAfter?.experiments) s.experiments = stateAfter.experiments;
  if (stateAfter?.memory) s.memory = stateAfter.memory;
  if (stateAfter?.session) {
    if ("currentFocus" in stateAfter.session) s.session.currentFocus = stateAfter.session.currentFocus;
    if (stateAfter.session.moveHistory) s.session.moveHistory = stateAfter.session.moveHistory;
  }
  saveState();
  return s;
}

export function setNarrative(markdown) {
  const s = loadState();
  s.narrative = { markdown, generatedAt: Date.now() };
  saveState();
}

// ── Helpers ───────────────────────────────────────

function mergeLegs(a = [], b = []) {
  const seen = new Set(a.map(x => normalize(x)));
  const out = [...a];
  for (const item of b) {
    const n = normalize(item);
    if (!seen.has(n)) { seen.add(n); out.push(item); }
  }
  return out.slice(-8); // keep last 8 per leg
}

function normalize(s) { return String(s || "").trim().toLowerCase().slice(0, 120); }
function uniqueArr(a) { return Array.from(new Set(a)); }

function confidenceFromLegs(n) {
  if (n.isAspirational) return "aspirational";
  const legs = n.legs || {};
  const count =
    (legs.demonstrated?.length > 0 ? 1 : 0) +
    (legs.limitation?.length > 0 ? 1 : 0) +
    (legs.external?.length > 0 ? 1 : 0);
  if (count === 3) return "demonstrated";
  if (count === 2) return "inferred";
  if (count === 1) return "low";
  return "needs_evidence";
}
