const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildTick } = require("../../engine/tick");

test("buildTick creates a tick with the user message and a generated id", () => {
  const tick = buildTick({ userMessage: "hi", state: {} });
  assert.ok(tick.tickId);
  assert.equal(tick.userMessage.content, "hi");
  assert.ok(tick.ts);
});
