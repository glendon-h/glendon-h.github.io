const VALID_OPS = new Set(["focus", "upsertNode", "addEdge", "move", "logHypothesis", "proposeExperiment", "memory"]);

function parseOps(text) {
  if (!text) return { spoken: "", ops: [], errors: ["empty response"] };
  const match = text.match(/```json-ops\s*([\s\S]*?)```/);
  if (!match) return { spoken: text.trim(), ops: [], errors: ["missing json-ops block"] };

  const spoken = text.replace(match[0], "").trim();
  try {
    const parsed = JSON.parse(match[1].trim());
    if (!Array.isArray(parsed)) return { spoken, ops: [], errors: ["json-ops block is not an array"] };
    const errors = validateOps(parsed);
    return { spoken, ops: parsed, errors };
  } catch (err) {
    return { spoken, ops: [], errors: [`invalid json-ops: ${err.message}`] };
  }
}

function validateOps(ops) {
  const errors = [];
  ops.forEach((op, index) => {
    if (!op || typeof op !== "object") errors.push(`op ${index} is not an object`);
    else if (!VALID_OPS.has(op.op)) errors.push(`op ${index} has unknown op "${op.op}"`);
  });
  return errors;
}

module.exports = { parseOps, validateOps };
