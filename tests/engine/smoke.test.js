const { test } = require("node:test");
const assert = require("node:assert/strict");
const { defaultState } = require("../../engine/state");

test("defaultState returns a fresh state object", () => {
  const s = defaultState();
  assert.equal(s.session.turnCount, 0);
  assert.deepEqual(s.graph.nodes, []);
});
