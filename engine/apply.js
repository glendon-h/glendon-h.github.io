const { randomUUID } = require("node:crypto");

function applyOpsToState(inputState, ops = []) {
  const state = JSON.parse(JSON.stringify(inputState));
  const applied = [];
  const rejected = [];

  for (const op of Array.isArray(ops) ? ops : []) {
    try {
      switch (op.op) {
        case "focus":
          state.session.currentFocus = {
            trunk: op.trunk || null,
            branch: op.branch || null,
            nodeId: op.nodeId || null
          };
          applied.push(op);
          break;
        case "upsertNode": {
          const node = op.node || {};
          if (!node.trunk || !node.label) throw new Error("missing node trunk or label");
          if (!node.id) {
            if (!node.branch) throw new Error("missing node id or branch (needed to synthesize id)");
            node.id = synthesizeNodeId(node.trunk, node.branch, node.label);
          }
          upsertNode(state, node);
          applied.push({ ...op, node });
          break;
        }
        case "addEdge":
          if (!op.edge?.source || !op.edge?.target) throw new Error("missing edge source or target");
          if (op.edge.kind === "cross_trunk") {
            const src = state.graph.nodes.find(n => n.id === op.edge.source);
            const tgt = state.graph.nodes.find(n => n.id === op.edge.target);
            if (src && tgt && src.trunk === tgt.trunk) {
              throw new Error("cross_trunk edge requires source and target in different trunks");
            }
          }
          addEdge(state, op.edge);
          applied.push(op);
          break;
        case "move":
          if (!op.id) throw new Error("missing move id");
          state.session.moveHistory.push({
            id: op.id,
            trunk: op.trunk || null,
            branch: op.branch || null,
            ts: Date.now()
          });
          state.session.moveHistory = state.session.moveHistory.slice(-200);
          applied.push(op);
          break;
        case "logHypothesis":
          if (!op.hypothesis?.text) throw new Error("missing hypothesis text");
          state.hypotheses.push({
            id: op.hypothesis.id || randomUUID(),
            type: op.hypothesis.type || "suspicion",
            text: op.hypothesis.text,
            evidence: op.hypothesis.evidence || "",
            targetNodeIds: op.hypothesis.targetNodeIds || [],
            ts: Date.now()
          });
          applied.push(op);
          break;
        case "proposeExperiment":
          if (!op.experiment?.text) throw new Error("missing experiment text");
          state.experiments.push({
            id: op.experiment.id || randomUUID(),
            text: op.experiment.text,
            targetNodeId: op.experiment.targetNodeId || null,
            status: op.experiment.status || "proposed",
            timeHorizon: op.experiment.timeHorizon || null,
            ts: Date.now()
          });
          applied.push(op);
          break;
        case "memory":
          if (!op.text) throw new Error("missing memory text");
          state.memory.push({ ts: Date.now(), text: op.text, nodeRef: op.nodeRef || null, kind: op.kind || null });
          applied.push(op);
          break;
        default:
          throw new Error(`unknown op "${op.op}"`);
      }
    } catch (err) {
      rejected.push({ op, error: err.message || String(err) });
    }
  }

  return { state, applied, rejected };
}

function upsertNode(state, node) {
  const existing = state.graph.nodes.find(n => n.id === node.id);
  if (existing) {
    const merged = {
      ...existing,
      ...node,
      legs: {
        demonstrated: mergeLegs(existing.legs?.demonstrated, node.legs?.demonstrated),
        limitation: mergeLegs(existing.legs?.limitation, node.legs?.limitation),
        external: mergeLegs(existing.legs?.external, node.legs?.external)
      },
      evidenceDetail: uniqueEvidenceDetail([
        ...(existing.evidenceDetail || []),
        ...(node.evidenceDetail || [])
      ]),
      evidenceSources: uniqueArr([
        ...(existing.evidenceSources || []),
        ...(node.evidenceSources || [])
      ]),
      ts: Date.now()
    };
    merged.confidence = confidenceFromLegs(merged);
    Object.assign(existing, merged);
    return;
  }

  const created = {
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
    evidenceDetail: node.evidenceDetail || [],
    evidenceSources: node.evidenceSources || ["interview"],
    ts: Date.now()
  };
  created.confidence = confidenceFromLegs(created);
  state.graph.nodes.push(created);
}

function addEdge(state, edge) {
  const id = edge.id || `${edge.source}->${edge.target}:${edge.kind || "cross"}`;
  if (state.graph.edges.find(e => e.id === id)) return;
  state.graph.edges.push({ id, kind: "cross", ...edge });
}

function mergeLegs(a = [], b = []) {
  const seen = new Set(a.map(normalize));
  const out = [...a];
  for (const item of b || []) {
    const normalized = normalize(item);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(item);
    }
  }
  return out.slice(-8);
}

function normalize(value) {
  return String(value || "").trim().toLowerCase().slice(0, 120);
}

function uniqueArr(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function confidenceFromLegs(node) {
  if (node.isAspirational) return "aspirational";
  const legs = node.legs || {};
  const count =
    (legs.demonstrated?.length > 0 ? 1 : 0) +
    (legs.limitation?.length > 0 ? 1 : 0) +
    (legs.external?.length > 0 ? 1 : 0);
  if (count === 3) return "demonstrated";
  if (count === 2) return "inferred";
  if (count === 1) return "low";
  return "needs_evidence";
}

function synthesizeNodeId(trunk, branch, label) {
  return [trunk, branch, slug(label)].filter(Boolean).join(".");
}

function slug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
}

function uniqueEvidenceDetail(items) {
  const seen = new Set();
  const out = [];
  for (const item of items || []) {
    const key = `${item.leg}|${normalize(item.summary)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out.slice(-32);
}

module.exports = { applyOpsToState };
