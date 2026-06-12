const { test } = require("node:test");
const assert = require("node:assert/strict");
const { toolCallsToOps, runScribe } = require("../../engine/scribe");

test("upsert_node tool call becomes upsertNode op with evidenceDetail and bucketed legs", () => {
  const ops = toolCallsToOps([{
    name: "upsert_node",
    args: {
      trunk: "skills",
      branch: "skills.design",
      label: "Tunnel vision",
      evidence: [
        { leg: "limitation", summary: "Self-identified tendency", anchor: "I get tunnel vision", source: "user_quote" },
        { leg: "external", summary: "Colleague better at scoping", source: "interviewer_observation" }
      ]
    }
  }]);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, "upsertNode");
  assert.equal(ops[0].node.trunk, "skills");
  assert.equal(ops[0].node.branch, "skills.design");
  assert.equal(ops[0].node.label, "Tunnel vision");
  assert.deepEqual(ops[0].node.legs.demonstrated, []);
  assert.equal(ops[0].node.legs.limitation.length, 1);
  assert.equal(ops[0].node.legs.external.length, 1);
  assert.equal(ops[0].node.evidenceDetail.length, 2);
});

test("upsert_node with id preserves it", () => {
  const ops = toolCallsToOps([{
    name: "upsert_node",
    args: {
      id: "skills.skills.design.tunnel-vision",
      trunk: "skills",
      branch: "skills.design",
      label: "Tunnel vision",
      evidence: [{ leg: "limitation", summary: "x", source: "user_claim" }]
    }
  }]);
  assert.equal(ops[0].node.id, "skills.skills.design.tunnel-vision");
});

test("add_edge cross_trunk without note is dropped with an error", () => {
  const result = toolCallsToOpsDetailed([{
    name: "add_edge",
    args: { source: "a", target: "b", kind: "cross_trunk" }
  }]);
  assert.equal(result.ops.length, 0);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /cross_trunk requires note/);
});

test("log_hypothesis tool call becomes logHypothesis op", () => {
  const ops = toolCallsToOps([{
    name: "log_hypothesis",
    args: { type: "tension", text: "X", evidence: "Y" }
  }]);
  assert.equal(ops[0].op, "logHypothesis");
  assert.equal(ops[0].hypothesis.type, "tension");
  assert.equal(ops[0].hypothesis.text, "X");
  assert.equal(ops[0].hypothesis.evidence, "Y");
});

test("propose_experiment tool call becomes proposeExperiment op", () => {
  const ops = toolCallsToOps([{
    name: "propose_experiment",
    args: { text: "Probe Z", target_node_id: "n1", time_horizon: "this-week" }
  }]);
  assert.equal(ops[0].op, "proposeExperiment");
  assert.equal(ops[0].experiment.targetNodeId, "n1");
  assert.equal(ops[0].experiment.timeHorizon, "this-week");
});

test("note_memory tool call becomes memory op", () => {
  const ops = toolCallsToOps([{
    name: "note_memory",
    args: { text: "M", kind: "pattern" }
  }]);
  assert.equal(ops[0].op, "memory");
  assert.equal(ops[0].text, "M");
  assert.equal(ops[0].kind, "pattern");
});

test("unknown tool name produces an error and no op", () => {
  const result = toolCallsToOpsDetailed([{ name: "do_a_thing", args: {} }]);
  assert.equal(result.ops.length, 0);
  assert.equal(result.errors.length, 1);
});

test("tool call with provider parse error produces an error and no op", () => {
  const result = toolCallsToOpsDetailed([
    { name: "upsert_node", args: null, error: "invalid arguments JSON (Unexpected token)" }
  ]);
  assert.equal(result.ops.length, 0);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /invalid arguments JSON/);
});

function toolCallsToOpsDetailed(calls) {
  const { toolCallsToOpsDetailed: fn } = require("../../engine/scribe");
  return fn(calls);
}

test("runScribe builds a request, calls provider, returns ops and rawToolCalls", async () => {
  const { runScribe } = require("../../engine/scribe");
  const fakeProvider = async (request) => {
    assert.ok(Array.isArray(request.tools));
    assert.equal(request.tools[0].function, undefined);   // neutral shape passed through
    assert.equal(request.toolChoice, "auto");
    assert.equal(request.role, "scribe");
    assert.ok(typeof request.maxTokens === "number");
    assert.ok(request.messages[0].content.includes("latest exchange"));
    return {
      toolCalls: [{
        name: "upsert_node",
        args: {
          trunk: "skills",
          branch: "skills.design",
          label: "Tunnel vision",
          evidence: [{ leg: "limitation", summary: "x", source: "user_claim" }]
        }
      }]
    };
  };
  const scribeView = {
    lastExchange: { user: "I overbuild", paar: "Tell me more." },
    existingNodeIndex: [],
    taxonomy: { trunks: [] },
    openHypotheses: []
  };
  const result = await runScribe(scribeView, { providerCall: fakeProvider, model: "test-model" });
  assert.equal(result.ops.length, 1);
  assert.equal(result.ops[0].node.trunk, "skills");
  assert.equal(result.rawToolCalls.length, 1);
});

test("note_turn yields move + focus ops", () => {
  const ops = toolCallsToOps([{
    name: "note_turn",
    args: { move: "evidence", focus: { trunk: "skills", branch: "skills.analysis", node_id: "n1" } }
  }]);
  const move = ops.find(o => o.op === "move");
  const focus = ops.find(o => o.op === "focus");
  assert.equal(move.id, "evidence");
  assert.equal(move.trunk, "skills");
  assert.equal(focus.nodeId, "n1");
  assert.equal(focus.trunk, "skills");
  assert.equal(focus.branch, "skills.analysis");
});

test("note_turn with only move yields a single move op", () => {
  const ops = toolCallsToOps([{ name: "note_turn", args: { move: "comparison" } }]);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, "move");
  assert.equal(ops[0].id, "comparison");
});

test("note_turn with only focus yields a single focus op", () => {
  const ops = toolCallsToOps([{
    name: "note_turn",
    args: { focus: { trunk: "skills", branch: "skills.analysis", node_id: "n2" } }
  }]);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, "focus");
  assert.equal(ops[0].nodeId, "n2");
  assert.equal(ops[0].trunk, "skills");
  assert.equal(ops[0].branch, "skills.analysis");
});

test("runScribe surfaces sessionComplete from note_turn", async () => {
  const fakeProvider = async () => ({
    toolCalls: [{ name: "note_turn", args: { session_complete: true } }],
    model: "m", usage: null
  });
  const result = await runScribe(
    { lastExchange: { user: "x", paar: "y" }, existingNodeIndex: [], openHypotheses: [], taxonomy: { trunks: [] } },
    { providerCall: fakeProvider, model: "m" }
  );
  assert.equal(result.sessionComplete, true);
});

test("runScribe sessionComplete defaults false with no note_turn", async () => {
  const fakeProvider = async () => ({ toolCalls: [], model: "m", usage: null });
  const result = await runScribe(
    { lastExchange: { user: "x", paar: "y" }, existingNodeIndex: [], openHypotheses: [], taxonomy: { trunks: [] } },
    { providerCall: fakeProvider, model: "m" }
  );
  assert.equal(result.sessionComplete, false);
});
