const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildTick, mergeOps } = require("../../engine/tick");

test("buildTick creates a tick with the user message and a generated id", () => {
  const tick = buildTick({ userMessage: "hi", state: {} });
  assert.ok(tick.tickId);
  assert.equal(tick.userMessage.content, "hi");
  assert.ok(tick.ts);
});

test("mergeOps: scribe upsertNode for same id replaces legacy upsertNode", () => {
  const legacy = [
    { op: "upsertNode", node: { id: "skills.x.y", trunk: "skills", label: "Y" } },
    { op: "logHypothesis", hypothesis: { text: "legacy hyp" } }
  ];
  const scribe = [
    { op: "upsertNode", node: { id: "skills.x.y", trunk: "skills", label: "Y", legs: { demonstrated: [], limitation: ["new"], external: [] } } }
  ];
  const result = mergeOps(legacy, scribe);
  const upserts = result.ops.filter(o => o.op === "upsertNode");
  assert.equal(upserts.length, 1);
  assert.deepEqual(upserts[0].node.legs.limitation, ["new"]);
  assert.equal(result.divergence.upserts.length, 1);
  assert.equal(result.divergence.upserts[0].id, "skills.x.y");
});

test("mergeOps: non-conflicting ops are concatenated", () => {
  const legacy = [{ op: "logHypothesis", hypothesis: { text: "A" } }];
  const scribe = [{ op: "logHypothesis", hypothesis: { text: "B" } }];
  const result = mergeOps(legacy, scribe);
  assert.equal(result.ops.length, 2);
});

test("mergeOps: scribe upsertNode without explicit id matches legacy by synthesized id", () => {
  const legacy = [
    { op: "upsertNode", node: { id: "skills.skills.design.tunnel-vision", trunk: "skills", branch: "skills.design", label: "Tunnel vision" } }
  ];
  const scribe = [
    { op: "upsertNode", node: { trunk: "skills", branch: "skills.design", label: "Tunnel vision", legs: { demonstrated: [], limitation: ["scribe"], external: [] } } }
  ];
  const result = mergeOps(legacy, scribe);
  const upserts = result.ops.filter(o => o.op === "upsertNode");
  assert.equal(upserts.length, 1);
  assert.deepEqual(upserts[0].node.legs.limitation, ["scribe"]);
});
