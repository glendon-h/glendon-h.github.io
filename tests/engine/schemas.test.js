const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildScribeTools, allBranches } = require("../../engine/schemas");

test("allBranches returns a flat array of every trunk.branch value", () => {
  const branches = allBranches();
  assert.ok(branches.includes("skills.design"));
  assert.ok(branches.includes("work.diligence"));
  assert.ok(branches.includes("knowledge.industry"));
  assert.equal(branches.length, 6 + 7 + 6 + 7 + 6 + 6); // sum from taxonomy.js
});

test("buildScribeTools returns the six tools with correct names", () => {
  const tools = buildScribeTools();
  const names = tools.map(t => t.name).sort();
  assert.deepEqual(names, ["add_edge", "log_hypothesis", "note_memory", "note_turn", "propose_experiment", "upsert_node"]);
});

test("buildScribeTools returns neutral shape (no OpenAI function envelope)", () => {
  for (const tool of buildScribeTools()) {
    assert.equal(tool.type, undefined);
    assert.equal(tool.function, undefined);
    assert.equal(typeof tool.name, "string");
    assert.equal(typeof tool.description, "string");
    assert.equal(tool.parameters.type, "object");
  }
});

test("upsert_node requires trunk, branch, label, evidence", () => {
  const tools = buildScribeTools();
  const upsert = tools.find(t => t.name === "upsert_node");
  assert.deepEqual(upsert.parameters.required.sort(), ["branch", "evidence", "label", "trunk"]);
});

test("upsert_node evidence item requires leg, summary, source", () => {
  const tools = buildScribeTools();
  const upsert = tools.find(t => t.name === "upsert_node");
  const evItem = upsert.parameters.properties.evidence.items;
  assert.deepEqual(evItem.required.sort(), ["leg", "source", "summary"]);
  assert.deepEqual(evItem.properties.leg.enum.sort(), ["demonstrated", "external", "limitation"]);
  assert.deepEqual(evItem.properties.source.enum.sort(), ["artifact", "interviewer_observation", "user_claim", "user_quote"]);
});

test("upsert_node trunk enum matches the six trunks", () => {
  const tools = buildScribeTools();
  const upsert = tools.find(t => t.name === "upsert_node");
  assert.deepEqual(
    upsert.parameters.properties.trunk.enum.sort(),
    ["abilities", "contexts", "interests", "knowledge", "skills", "work-styles"]
  );
});

test("add_edge kind enum is cross_trunk and same_trunk", () => {
  const tools = buildScribeTools();
  const edge = tools.find(t => t.name === "add_edge");
  assert.deepEqual(edge.parameters.properties.kind.enum.sort(), ["cross_trunk", "same_trunk"]);
});

test("log_hypothesis type enum is the four spec values", () => {
  const tools = buildScribeTools();
  const hyp = tools.find(t => t.name === "log_hypothesis");
  assert.deepEqual(
    hyp.parameters.properties.type.enum.sort(),
    ["avoidance", "contradiction", "suspicion", "tension"]
  );
});

test("propose_experiment requires text, target_node_id, time_horizon", () => {
  const tools = buildScribeTools();
  const exp = tools.find(t => t.name === "propose_experiment");
  assert.deepEqual(exp.parameters.required.sort(), ["target_node_id", "text", "time_horizon"]);
  assert.deepEqual(
    exp.parameters.properties.time_horizon.enum.sort(),
    ["this-month", "this-quarter", "this-week"]
  );
});

test("buildScribeTools includes note_turn with move/focus/session_complete", () => {
  const tools = buildScribeTools();
  const noteTurn = tools.find(t => t.name === "note_turn");
  assert.ok(noteTurn, "note_turn tool present");
  assert.ok(noteTurn.parameters.properties.move);
  assert.ok(noteTurn.parameters.properties.focus);
  assert.ok(noteTurn.parameters.properties.session_complete);
});
