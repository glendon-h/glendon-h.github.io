const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const TRACE_DIR = path.join(__dirname, "..", ".paar-traces");

function buildTick({ userMessage, state, sessionId = "default" }) {
  return {
    tickId: randomUUID(),
    ts: new Date().toISOString(),
    sessionId,
    userMessage: { content: String(userMessage || ""), ts: Date.now() },
    state: { turnCountBefore: state?.session?.turnCount || 0 }
  };
}

function mergeOps(legacyOps, scribeOps) {
  const out = [];
  const divergence = { upserts: [] };
  const scribeUpserts = new Map();

  for (const op of scribeOps || []) {
    if (op.op === "upsertNode") {
      const id = op.node?.id || synthesizeNodeId(op.node);
      scribeUpserts.set(id, op);
    }
  }

  for (const op of legacyOps || []) {
    if (op.op === "upsertNode") {
      const id = op.node?.id || synthesizeNodeId(op.node);
      if (scribeUpserts.has(id)) {
        divergence.upserts.push({ id, legacy: op, scribe: scribeUpserts.get(id) });
        continue;
      }
    }
    out.push(op);
  }
  out.push(...(scribeOps || []));

  return { ops: out, divergence };
}

function synthesizeNodeId(node) {
  if (!node) return "";
  return [node.trunk, node.branch, slug(node.label)].filter(Boolean).join(".");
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

async function persistTick(tick) {
  await fs.mkdir(TRACE_DIR, { recursive: true });
  const file = path.join(TRACE_DIR, `${tick.ts.replace(/[:.]/g, "-")}-${tick.tickId.slice(0, 8)}.tick.json`);
  await fs.writeFile(file, JSON.stringify(tick, null, 2));
  return file;
}

module.exports = { buildTick, mergeOps, persistTick };
