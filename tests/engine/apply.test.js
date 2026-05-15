const { test } = require("node:test");
const assert = require("node:assert/strict");
const { applyOpsToState } = require("../../engine/apply");
const { defaultState } = require("../../engine/state");

test("upsertNode synthesizes id from trunk+branch+label when id missing", () => {
  const state = defaultState();
  const result = applyOpsToState(state, [{
    op: "upsertNode",
    node: {
      trunk: "skills",
      branch: "skills.design",
      label: "Tunnel vision",
      legs: { demonstrated: [], limitation: ["x"], external: [] }
    }
  }]);
  assert.equal(result.rejected.length, 0);
  assert.equal(result.state.graph.nodes.length, 1);
  assert.equal(result.state.graph.nodes[0].id, "skills.skills.design.tunnel-vision");
});

test("upsertNode merges by synthesized id when called twice with same trunk+branch+label", () => {
  const state = defaultState();
  const r1 = applyOpsToState(state, [{
    op: "upsertNode",
    node: { trunk: "skills", branch: "skills.design", label: "Tunnel vision", legs: { demonstrated: [], limitation: ["first"], external: [] } }
  }]);
  const r2 = applyOpsToState(r1.state, [{
    op: "upsertNode",
    node: { trunk: "skills", branch: "skills.design", label: "Tunnel vision", legs: { demonstrated: [], limitation: ["second"], external: [] } }
  }]);
  assert.equal(r2.state.graph.nodes.length, 1);
  assert.deepEqual(r2.state.graph.nodes[0].legs.limitation, ["first", "second"]);
});

test("upsertNode stores evidenceDetail when provided", () => {
  const state = defaultState();
  const result = applyOpsToState(state, [{
    op: "upsertNode",
    node: {
      trunk: "skills",
      branch: "skills.design",
      label: "Tunnel vision",
      legs: { demonstrated: [], limitation: ["Self-identified tendency"], external: [] },
      evidenceDetail: [{
        leg: "limitation",
        summary: "Self-identified tendency",
        anchor: "I get tunnel vision",
        source: "user_quote"
      }]
    }
  }]);
  assert.equal(result.rejected.length, 0);
  assert.equal(result.state.graph.nodes[0].evidenceDetail.length, 1);
  assert.equal(result.state.graph.nodes[0].evidenceDetail[0].source, "user_quote");
});

test("upsertNode without id, trunk, branch, or label is rejected", () => {
  const state = defaultState();
  const result = applyOpsToState(state, [{ op: "upsertNode", node: { label: "x" } }]);
  assert.equal(result.applied.length, 0);
  assert.equal(result.rejected.length, 1);
});

test("memory op preserves kind", () => {
  const state = defaultState();
  const result = applyOpsToState(state, [{ op: "memory", text: "M", kind: "pattern" }]);
  assert.equal(result.rejected.length, 0);
  assert.equal(result.state.memory[0].kind, "pattern");
});

test("logHypothesis op preserves targetNodeIds", () => {
  const state = defaultState();
  const result = applyOpsToState(state, [{
    op: "logHypothesis",
    hypothesis: { type: "tension", text: "x", evidence: "y", targetNodeIds: ["n1", "n2"] }
  }]);
  assert.equal(result.rejected.length, 0);
  assert.deepEqual(result.state.hypotheses[0].targetNodeIds, ["n1", "n2"]);
});

test("proposeExperiment op preserves timeHorizon", () => {
  const state = defaultState();
  const result = applyOpsToState(state, [{
    op: "proposeExperiment",
    experiment: { text: "x", targetNodeId: "n1", timeHorizon: "this-week" }
  }]);
  assert.equal(result.rejected.length, 0);
  assert.equal(result.state.experiments[0].timeHorizon, "this-week");
});

test("addEdge cross_trunk between same-trunk nodes is rejected", () => {
  const state = defaultState();
  state.graph.nodes.push(
    { id: "a", trunk: "skills", label: "A", legs: { demonstrated: [], limitation: [], external: [] } },
    { id: "b", trunk: "skills", label: "B", legs: { demonstrated: [], limitation: [], external: [] } }
  );
  const result = applyOpsToState(state, [{ op: "addEdge", edge: { source: "a", target: "b", kind: "cross_trunk", note: "test" } }]);
  assert.equal(result.applied.length, 0);
  assert.equal(result.rejected.length, 1);
  assert.match(result.rejected[0].error, /different trunks/);
});

test("addEdge cross_trunk between different-trunk nodes succeeds", () => {
  const state = defaultState();
  state.graph.nodes.push(
    { id: "a", trunk: "skills", label: "A", legs: { demonstrated: [], limitation: [], external: [] } },
    { id: "b", trunk: "knowledge", label: "B", legs: { demonstrated: [], limitation: [], external: [] } }
  );
  const result = applyOpsToState(state, [{ op: "addEdge", edge: { source: "a", target: "b", kind: "cross_trunk", note: "test" } }]);
  assert.equal(result.applied.length, 1);
  assert.equal(result.state.graph.edges.length, 1);
});
