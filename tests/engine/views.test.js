const { test } = require("node:test");
const assert = require("node:assert/strict");
const { deriveScribeView } = require("../../engine/views");
const { defaultState } = require("../../engine/state");

test("deriveScribeView returns expected shape on empty state", () => {
  const state = defaultState();
  const view = deriveScribeView(state, { user: "hi", paar: "hello" });
  assert.equal(view.lastExchange.user, "hi");
  assert.equal(view.lastExchange.paar, "hello");
  assert.deepEqual(view.existingNodeIndex, []);
  assert.ok(Array.isArray(view.taxonomy.trunks));
  assert.deepEqual(view.openHypotheses, []);
});

test("deriveScribeView surfaces existing node index entries", () => {
  const state = defaultState();
  state.graph.nodes.push({
    id: "skills.design.tunnel-vision",
    label: "Tunnel vision",
    trunk: "skills",
    branch: "skills.design",
    legs: { demonstrated: [], limitation: ["..."], external: [] }
  });
  const view = deriveScribeView(state, { user: "", paar: "" });
  assert.deepEqual(view.existingNodeIndex, [{
    id: "skills.design.tunnel-vision",
    label: "Tunnel vision",
    trunk: "skills",
    branch: "skills.design"
  }]);
});

test("deriveScribeView passes through open hypotheses verbatim", () => {
  const state = defaultState();
  state.hypotheses.push({ id: "h1", type: "tension", text: "x", evidence: "y", ts: 1 });
  const view = deriveScribeView(state, { user: "", paar: "" });
  assert.equal(view.openHypotheses.length, 1);
  assert.equal(view.openHypotheses[0].type, "tension");
});
