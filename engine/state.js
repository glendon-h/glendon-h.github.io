function defaultState() {
  return {
    user: { displayName: "", stage: "mid" },
    session: { turnCount: 0, currentFocus: null, moveHistory: [] },
    graph: { nodes: [], edges: [] },
    transcript: [],
    hypotheses: [],
    experiments: [],
    memory: []
  };
}

function normalizeState(input = {}) {
  const base = defaultState();
  return {
    ...base,
    ...input,
    user: { ...base.user, ...(input.user || {}) },
    session: { ...base.session, ...(input.session || {}) },
    graph: { ...base.graph, ...(input.graph || {}) },
    transcript: Array.isArray(input.transcript) ? input.transcript : [],
    hypotheses: Array.isArray(input.hypotheses) ? input.hypotheses : [],
    experiments: Array.isArray(input.experiments) ? input.experiments : [],
    memory: Array.isArray(input.memory) ? input.memory : []
  };
}

function toMessages(transcript) {
  const out = [];
  let seenUser = false;
  for (const entry of transcript || []) {
    if (entry.role === "user") {
      seenUser = true;
      out.push({ role: "user", content: entry.content || "" });
    } else if (entry.role === "paar" && seenUser) {
      out.push({ role: "assistant", content: entry.raw || entry.content || "" });
    }
  }
  const collapsed = [];
  for (const msg of out) {
    const last = collapsed[collapsed.length - 1];
    if (last && last.role === msg.role) last.content += "\n\n" + msg.content;
    else collapsed.push({ ...msg });
  }
  return collapsed;
}

module.exports = { defaultState, normalizeState, toMessages };
