function toolCallsToOps(toolCalls) {
  return toolCallsToOpsDetailed(toolCalls).ops;
}

function toolCallsToOpsDetailed(toolCalls) {
  const ops = [];
  const errors = [];
  for (const call of toolCalls || []) {
    const name = call?.function?.name;
    let args;
    try {
      args = JSON.parse(call?.function?.arguments || "{}");
    } catch (err) {
      errors.push(`tool ${name || "?"}: invalid arguments JSON (${err.message})`);
      continue;
    }
    try {
      const op = translate(name, args);
      if (op) ops.push(op);
    } catch (err) {
      errors.push(`tool ${name}: ${err.message}`);
    }
  }
  return { ops, errors };
}

function translate(name, args) {
  switch (name) {
    case "upsert_node":        return translateUpsertNode(args);
    case "add_edge":           return translateAddEdge(args);
    case "log_hypothesis":     return translateLogHypothesis(args);
    case "propose_experiment": return translateProposeExperiment(args);
    case "note_memory":        return translateNoteMemory(args);
    default: throw new Error(`unknown tool "${name}"`);
  }
}

function translateUpsertNode(args) {
  const legs = { demonstrated: [], limitation: [], external: [] };
  const evidenceDetail = [];
  for (const item of args.evidence || []) {
    if (!item?.leg || !legs[item.leg]) continue;
    legs[item.leg].push(item.summary);
    evidenceDetail.push({
      leg: item.leg,
      summary: item.summary,
      anchor: item.anchor || null,
      source: item.source || "user_claim"
    });
  }
  return {
    op: "upsertNode",
    node: {
      id: args.id || undefined,
      trunk: args.trunk,
      branch: args.branch,
      label: args.label,
      isAspirational: !!args.is_aspirational,
      legs,
      evidenceDetail,
      refusal: args.refusal || undefined
    }
  };
}

function translateAddEdge(args) {
  if (args.kind === "cross_trunk" && !args.note) {
    throw new Error("cross_trunk requires note");
  }
  return {
    op: "addEdge",
    edge: { source: args.source, target: args.target, kind: args.kind, note: args.note || "" }
  };
}

function translateLogHypothesis(args) {
  return {
    op: "logHypothesis",
    hypothesis: {
      type: args.type,
      text: args.text,
      evidence: args.evidence,
      targetNodeIds: args.target_node_ids || []
    }
  };
}

function translateProposeExperiment(args) {
  return {
    op: "proposeExperiment",
    experiment: {
      text: args.text,
      targetNodeId: args.target_node_id,
      timeHorizon: args.time_horizon
    }
  };
}

function translateNoteMemory(args) {
  return { op: "memory", text: args.text, kind: args.kind, nodeRef: args.node_ref || null };
}

module.exports = { toolCallsToOps, toolCallsToOpsDetailed };
