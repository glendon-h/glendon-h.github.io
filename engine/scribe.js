function toolCallsToOps(toolCalls) {
  return toolCallsToOpsDetailed(toolCalls).ops;
}

function toolCallsToOpsDetailed(toolCalls) {
  const ops = [];
  const errors = [];
  for (const call of toolCalls || []) {
    const name = call?.name;
    if (call?.error || !call?.args || typeof call.args !== "object") {
      errors.push(`tool ${name || "?"}: ${call?.error || "missing parsed args"}`);
      continue;
    }
    try {
      const op = translate(name, call.args);
      if (Array.isArray(op)) ops.push(...op);
      else if (op) ops.push(op);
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
    case "note_turn":          return translateNoteTurn(args);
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

function translateNoteTurn(args) {
  const ops = [];
  if (args.move) {
    ops.push({ op: "move", id: args.move, trunk: args.focus?.trunk || null, branch: args.focus?.branch || null });
  }
  if (args.focus?.node_id) {
    ops.push({ op: "focus", trunk: args.focus.trunk || null, branch: args.focus.branch || null, nodeId: args.focus.node_id });
  }
  return ops; // array; toolCallsToOpsDetailed flattens
}

module.exports = { toolCallsToOps, toolCallsToOpsDetailed };

const { buildScribeTools } = require("./schemas");

async function runScribe(scribeView, { providerCall, model, maxTokens = 1500, temperature = 0.3 }) {
  const tools = buildScribeTools();
  const system = [{ text: buildScribeSystem(), cache: true }];
  const userPayload = buildScribeUserMessage(scribeView);

  const result = await providerCall({
    model,
    system,
    messages: [{ role: "user", content: userPayload }],
    tools,
    toolChoice: "auto",
    maxTokens,
    temperature,
    role: "scribe"
  });

  const rawToolCalls = result.toolCalls || [];
  const { ops, errors } = toolCallsToOpsDetailed(rawToolCalls);
  const sessionComplete = rawToolCalls.some(c => c?.name === "note_turn" && c.args?.session_complete === true);
  return {
    ops,
    errors,
    sessionComplete,
    rawToolCalls,
    model: result.model,
    usage: result.usage || null,
    latencyMs: result.latencyMs || null,
    reasoningText: result.reasoningText || ""
  };
}

function buildScribeSystem() {
  return [
    "You are the Scribe. You read the latest exchange in a Paar interview and emit typed tool calls that update the skill graph, hypotheses, experiments, and cross-session memory.",
    "Voice rules do not apply to you — you produce no prose for the user. You only emit tool calls.",
    "Each trunk represents a different KIND of thing. Misfiling a node into the wrong trunk breaks the combinatorial thesis. Re-read the tool descriptions if unsure.",
    "Use ids from existing_node_index when updating; omit id when creating.",
    "If the exchange does not warrant any updates, emit no tool calls."
  ].join("\n\n");
}

function buildScribeUserMessage(view) {
  const idx = (view.existingNodeIndex || [])
    .map(n => `- ${n.id} [${n.trunk}/${n.branch || "?"}]: ${n.label}`)
    .join("\n") || "(none yet)";
  const hyp = (view.openHypotheses || [])
    .map(h => `- (${h.type}) ${h.text}`)
    .join("\n") || "(none)";
  const trunks = (view.taxonomy?.trunks || [])
    .map(t => `${t.id}: ${t.branches.join(", ")}`)
    .join("\n");

  return [
    "latest exchange:",
    `USER: ${view.lastExchange?.user || ""}`,
    `PAAR: ${view.lastExchange?.paar || ""}`,
    "",
    "Taxonomy (trunk: branches):",
    trunks,
    "",
    "Existing node index:",
    idx,
    "",
    "Open hypotheses:",
    hyp,
    "",
    "Analyze the latest exchange and emit tool calls for any nodes, edges, hypotheses, experiments, or memory notes warranted. Use existing node ids when updating."
  ].join("\n");
}

module.exports.runScribe = runScribe;
module.exports.buildScribeSystem = buildScribeSystem;
module.exports.buildScribeUserMessage = buildScribeUserMessage;
