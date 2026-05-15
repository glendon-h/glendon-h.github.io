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
