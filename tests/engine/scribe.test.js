const { test } = require("node:test");
const assert = require("node:assert/strict");
const { toolCallsToOps } = require("../../engine/scribe");

test("upsert_node tool call becomes upsertNode op with evidenceDetail and bucketed legs", () => {
  const ops = toolCallsToOps([{
    type: "function",
    function: {
      name: "upsert_node",
      arguments: JSON.stringify({
        trunk: "skills",
        branch: "skills.design",
        label: "Tunnel vision",
        evidence: [
          { leg: "limitation", summary: "Self-identified tendency", anchor: "I get tunnel vision", source: "user_quote" },
          { leg: "external", summary: "Colleague better at scoping", source: "interviewer_observation" }
        ]
      })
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
    type: "function",
    function: {
      name: "upsert_node",
      arguments: JSON.stringify({
        id: "skills.skills.design.tunnel-vision",
        trunk: "skills",
        branch: "skills.design",
        label: "Tunnel vision",
        evidence: [{ leg: "limitation", summary: "x", source: "user_claim" }]
      })
    }
  }]);
  assert.equal(ops[0].node.id, "skills.skills.design.tunnel-vision");
});

test("add_edge cross_trunk without note is dropped with an error", () => {
  const result = toolCallsToOpsDetailed([{
    type: "function",
    function: {
      name: "add_edge",
      arguments: JSON.stringify({ source: "a", target: "b", kind: "cross_trunk" })
    }
  }]);
  assert.equal(result.ops.length, 0);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /cross_trunk requires note/);
});

test("log_hypothesis tool call becomes logHypothesis op", () => {
  const ops = toolCallsToOps([{
    type: "function",
    function: {
      name: "log_hypothesis",
      arguments: JSON.stringify({ type: "tension", text: "X", evidence: "Y" })
    }
  }]);
  assert.equal(ops[0].op, "logHypothesis");
  assert.equal(ops[0].hypothesis.type, "tension");
  assert.equal(ops[0].hypothesis.text, "X");
  assert.equal(ops[0].hypothesis.evidence, "Y");
});

test("propose_experiment tool call becomes proposeExperiment op", () => {
  const ops = toolCallsToOps([{
    type: "function",
    function: {
      name: "propose_experiment",
      arguments: JSON.stringify({ text: "Probe Z", target_node_id: "n1", time_horizon: "this-week" })
    }
  }]);
  assert.equal(ops[0].op, "proposeExperiment");
  assert.equal(ops[0].experiment.targetNodeId, "n1");
  assert.equal(ops[0].experiment.timeHorizon, "this-week");
});

test("note_memory tool call becomes memory op", () => {
  const ops = toolCallsToOps([{
    type: "function",
    function: {
      name: "note_memory",
      arguments: JSON.stringify({ text: "M", kind: "pattern" })
    }
  }]);
  assert.equal(ops[0].op, "memory");
  assert.equal(ops[0].text, "M");
  assert.equal(ops[0].kind, "pattern");
});

test("unknown tool name produces an error and no op", () => {
  const result = toolCallsToOpsDetailed([{
    type: "function",
    function: { name: "do_a_thing", arguments: "{}" }
  }]);
  assert.equal(result.ops.length, 0);
  assert.equal(result.errors.length, 1);
});

test("invalid arguments JSON produces an error and no op", () => {
  const result = toolCallsToOpsDetailed([{
    type: "function",
    function: { name: "upsert_node", arguments: "not json" }
  }]);
  assert.equal(result.ops.length, 0);
  assert.equal(result.errors.length, 1);
});

function toolCallsToOpsDetailed(calls) {
  const { toolCallsToOpsDetailed: fn } = require("../../engine/scribe");
  return fn(calls);
}

test("runScribe builds a request, calls provider, returns ops and rawToolCalls", async () => {
  const { runScribe } = require("../../engine/scribe");
  const fakeProvider = async (request) => {
    assert.ok(Array.isArray(request.tools));
    assert.equal(request.tool_choice, "auto");
    assert.ok(request.messages[0].content.includes("latest exchange"));
    return {
      toolCalls: [{
        type: "function",
        function: {
          name: "upsert_node",
          arguments: JSON.stringify({
            trunk: "skills",
            branch: "skills.design",
            label: "Tunnel vision",
            evidence: [{ leg: "limitation", summary: "x", source: "user_claim" }]
          })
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
