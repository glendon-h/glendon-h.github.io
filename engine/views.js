const { TRUNKS } = require("./taxonomy");

function deriveScribeView(state, lastExchange) {
  return {
    lastExchange: {
      user: String(lastExchange?.user || ""),
      paar: String(lastExchange?.paar || "")
    },
    existingNodeIndex: (state.graph?.nodes || []).map(n => ({
      id: n.id,
      label: n.label,
      trunk: n.trunk,
      branch: n.branch || null
    })),
    taxonomy: { trunks: TRUNKS },
    openHypotheses: state.hypotheses || []
  };
}

module.exports = { deriveScribeView };
