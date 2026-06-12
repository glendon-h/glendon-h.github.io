const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildSystemPrompt, buildStaticPrefix, buildDynamicTail, buildSystemBlocks } = require("../../engine/prompt");

test("buildStaticPrefix is constant regardless of state (cacheable)", () => {
  const a = buildStaticPrefix();
  const b = buildStaticPrefix();
  assert.equal(a, b);
  assert.match(a, /# You are Paar/);
  assert.match(a, /Sobering moves:/);
  assert.match(a, /Taxonomy:/);
  assert.doesNotMatch(a, /Current user turn count/);
  assert.doesNotMatch(a, /checkpoint is due now/);
});

test("static prefix no longer instructs a json-ops block", () => {
  assert.doesNotMatch(buildStaticPrefix(), /json-ops/);
  assert.doesNotMatch(buildStaticPrefix(), /Output protocol/);
});

test("buildDynamicTail varies with turn count", () => {
  const early = buildDynamicTail({ user: {}, state: { session: { turnCount: 1 } } });
  const late = buildDynamicTail({ user: {}, state: { session: { turnCount: 10 } } });
  assert.match(early, /Current user turn count: 1\./);
  assert.match(early, /not mandatory yet/);
  assert.match(late, /Current user turn count: 10\./);
  assert.match(late, /checkpoint is due now/);
});

test("buildDynamicTail includes the interviewee name when set", () => {
  const named = buildDynamicTail({ user: { displayName: "Marie" }, state: {} });
  assert.match(named, /Marie/);
  const anon = buildDynamicTail({ user: {}, state: {} });
  assert.doesNotMatch(anon, /name is/);
});

test("buildSystemBlocks returns a cacheable prefix block plus a dynamic tail block", () => {
  const blocks = buildSystemBlocks({ user: {}, state: { session: { turnCount: 3 } } });
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].cache, true);
  assert.equal(blocks[0].text, buildStaticPrefix());
  assert.equal(blocks[1].cache, undefined);
  assert.match(blocks[1].text, /Current user turn count: 3\./);
});

test("buildSystemPrompt still returns the full concatenated prompt", () => {
  const full = buildSystemPrompt({ user: {}, state: { session: { turnCount: 2 } } });
  assert.match(full, /# You are Paar/);
  assert.match(full, /Current user turn count: 2\./);
});
