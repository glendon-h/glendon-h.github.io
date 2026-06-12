# Paar Scribe Split — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a second agent (the "Scribe") that runs after each Paar turn, calls the provider with typed tools, and emits graph/hypothesis/experiment/memory ops in parallel with the existing single-agent path. Behind a feature flag; legacy path remains the default until divergence traces are clean.

**Architecture:** Introduces a minimal `Tick` substrate, factor view derivation into pure functions, define a single schemas module, and wire a second provider call after the existing turn completes. Scribe-wins-on-conflict for `upsert_node` ops; divergence is logged for analysis.

**Tech Stack:** Node 20 (no new runtime deps), OpenAI-compatible chat-completions tool use via the existing `opencode-go` proxy, Node's built-in test runner (`node --test`).

---

## Background context for the engineer

- The codebase is a small Node service (`server.js`) plus a static frontend. Engine logic lives under `engine/`. State shape is in `engine/state.js`. Ops are applied via `engine/apply.js`. The system prompt lives in `engine/prompt.js`. Taxonomy and moves in `engine/taxonomy.js` and `engine/moves.js`.
- All model calls go through the `opencode-go` proxy at `https://opencode.ai/zen/go/v1/chat/completions`. Tool calling is verified working on `glm-5.1`, `kimi-k2.6`, and `deepseek-v4-flash` via this proxy. The OpenAI-compatible response shape is `choices[0].message.tool_calls[]`.
- Design spec: `docs/superpowers/specs/2026-05-14-paar-multi-agent-design.md`. Read §6 (tool schemas) and §9 (migration path) before starting.
- Per-turn trace files already get written to `.paar-traces/`. This plan extends that format; it does not replace `.paar-runs/` (which is the user-facing run log).
- No emojis in code or commits.

---

## File structure

**Create:**
- `engine/schemas.js` — single source of truth for Scribe tool schemas (OpenAI tool format).
- `engine/views.js` — pure functions deriving per-agent views from state.
- `engine/scribe.js` — Scribe agent: builds the request, parses `tool_calls`, translates to ops.
- `engine/tick.js` — Tick construction, merge logic, persistence.
- `tests/engine/schemas.test.js`
- `tests/engine/views.test.js`
- `tests/engine/scribe.test.js`
- `tests/engine/apply.test.js`
- `tests/engine/tick.test.js`

**Modify:**
- `engine/apply.js` — accept ops without explicit `id` (synthesize from `trunk+branch+label`); store `evidenceDetail[]` alongside flat legs.
- `server.js` — plumb `tools`/`tool_choice` through the provider call; surface `tool_calls` in the result; run Scribe in `handleEngineTurn` behind the feature flag.
- `package.json` — add `test` script.

---

## Task 1: Wire Node test runner

**Files:**
- Modify: `package.json`
- Create: `tests/engine/smoke.test.js`

- [ ] **Step 1: Write a smoke test that imports an existing module**

Create `tests/engine/smoke.test.js`:

```js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { defaultState } = require("../../engine/state");

test("defaultState returns a fresh state object", () => {
  const s = defaultState();
  assert.equal(s.session.turnCount, 0);
  assert.deepEqual(s.graph.nodes, []);
});
```

- [ ] **Step 2: Run it and confirm it fails (no test script yet)**

Run: `npm test`
Expected: error — "Missing script: test"

- [ ] **Step 3: Add the test script to `package.json`**

Replace the file contents with:

```json
{
  "name": "paar",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "start": "node server.js",
    "test": "node --test tests/"
  }
}
```

- [ ] **Step 4: Run the test runner and confirm it passes**

Run: `npm test`
Expected: smoke test passes; 1 test, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add package.json tests/engine/smoke.test.js
git commit -m "Wire Node built-in test runner with smoke test"
```

---

## Task 2: Schemas module — Scribe tool definitions

**Files:**
- Create: `engine/schemas.js`
- Create: `tests/engine/schemas.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/engine/schemas.test.js`:

```js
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

test("buildScribeTools returns the five tools with correct names", () => {
  const tools = buildScribeTools();
  const names = tools.map(t => t.function.name).sort();
  assert.deepEqual(names, ["add_edge", "log_hypothesis", "note_memory", "propose_experiment", "upsert_node"]);
});

test("upsert_node requires trunk, branch, label, evidence", () => {
  const tools = buildScribeTools();
  const upsert = tools.find(t => t.function.name === "upsert_node");
  assert.deepEqual(upsert.function.parameters.required.sort(), ["branch", "evidence", "label", "trunk"]);
});

test("upsert_node evidence item requires leg, summary, source", () => {
  const tools = buildScribeTools();
  const upsert = tools.find(t => t.function.name === "upsert_node");
  const evItem = upsert.function.parameters.properties.evidence.items;
  assert.deepEqual(evItem.required.sort(), ["leg", "source", "summary"]);
  assert.deepEqual(evItem.properties.leg.enum.sort(), ["demonstrated", "external", "limitation"]);
  assert.deepEqual(evItem.properties.source.enum.sort(), ["artifact", "interviewer_observation", "user_claim", "user_quote"]);
});

test("upsert_node trunk enum matches the six trunks", () => {
  const tools = buildScribeTools();
  const upsert = tools.find(t => t.function.name === "upsert_node");
  assert.deepEqual(
    upsert.function.parameters.properties.trunk.enum.sort(),
    ["abilities", "contexts", "interests", "knowledge", "skills", "work-styles"]
  );
});

test("add_edge kind enum is cross_trunk and same_trunk", () => {
  const tools = buildScribeTools();
  const edge = tools.find(t => t.function.name === "add_edge");
  assert.deepEqual(edge.function.parameters.properties.kind.enum.sort(), ["cross_trunk", "same_trunk"]);
});

test("log_hypothesis type enum is the four spec values", () => {
  const tools = buildScribeTools();
  const hyp = tools.find(t => t.function.name === "log_hypothesis");
  assert.deepEqual(
    hyp.function.parameters.properties.type.enum.sort(),
    ["avoidance", "contradiction", "suspicion", "tension"]
  );
});

test("propose_experiment requires text, target_node_id, time_horizon", () => {
  const tools = buildScribeTools();
  const exp = tools.find(t => t.function.name === "propose_experiment");
  assert.deepEqual(exp.function.parameters.required.sort(), ["target_node_id", "text", "time_horizon"]);
  assert.deepEqual(
    exp.function.parameters.properties.time_horizon.enum.sort(),
    ["this-month", "this-quarter", "this-week"]
  );
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npm test`
Expected: failure — Cannot find module `../../engine/schemas`.

- [ ] **Step 3: Implement `engine/schemas.js`**

Create `engine/schemas.js`:

```js
const { TRUNKS } = require("./taxonomy");

function allBranches() {
  return TRUNKS.flatMap(t => t.branches);
}

function buildScribeTools() {
  const trunkEnum = TRUNKS.map(t => t.id);
  const branchEnum = allBranches();

  return [
    {
      type: "function",
      function: {
        name: "upsert_node",
        description:
          "Create or update a skill-graph node. Each trunk represents a different KIND of thing: abilities are natural capacities, skills are learned craft, knowledge is content expertise, work-styles are how the person operates, interests are what they move toward, contexts are environments where they thrive. Misfile a node into the wrong trunk and the combinatorial thesis breaks. Use only when you have at least one piece of evidence from the latest exchange. Pass an existing node id to update; omit id to create.",
        parameters: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Required only when updating an existing node (use an id from existing_node_index in your context). Omit when creating."
            },
            trunk: { type: "string", enum: trunkEnum },
            branch: {
              type: "string",
              enum: branchEnum,
              description: "Must be a branch belonging to the chosen trunk."
            },
            label: { type: "string", description: "Leaf-node name in the user's framing when possible." },
            is_aspirational: { type: "boolean", default: false },
            evidence: {
              type: "array",
              minItems: 1,
              description: "At least one evidence item. Every item must carry an explicit leg classification.",
              items: {
                type: "object",
                properties: {
                  leg: {
                    type: "string",
                    enum: ["demonstrated", "limitation", "external"],
                    description: "demonstrated = concrete instance under real conditions. limitation = honest gap/failure/avoidance. external = comparison to another person, benchmark, or context where the skill was tested against others."
                  },
                  summary: { type: "string", description: "Canonical phrasing (<=180 chars)." },
                  anchor: { type: "string", description: "The user's actual words when available, otherwise the interviewer's observation." },
                  source: {
                    type: "string",
                    enum: ["user_claim", "user_quote", "interviewer_observation", "artifact"],
                    description: "user_claim = user asserted it. user_quote = captured verbatim. interviewer_observation = Paar's observation about how the user answered. artifact = drawn from an uploaded document."
                  }
                },
                required: ["leg", "summary", "source"]
              }
            },
            refusal: {
              type: "object",
              description: "Optional. Set when the user declined to engage with the probe on this node.",
              properties: {
                count: { type: "integer", minimum: 1 },
                notes: { type: "string" }
              },
              required: ["count"]
            }
          },
          required: ["trunk", "branch", "label", "evidence"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "add_edge",
        description:
          "Declare a relationship between two existing nodes. Cross-trunk edges represent combinatorial value and are first-class. Same-trunk edges are weaker signal; use sparingly. For cross_trunk you MUST supply a note explaining why this combination is notable.",
        parameters: {
          type: "object",
          properties: {
            source: { type: "string", description: "Source node id from existing_node_index." },
            target: { type: "string", description: "Target node id from existing_node_index." },
            kind: { type: "string", enum: ["cross_trunk", "same_trunk"] },
            note: { type: "string", description: "Required for cross_trunk." }
          },
          required: ["source", "target", "kind"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "log_hypothesis",
        description:
          "Record a suspicion, tension, avoidance pattern, or contradiction the interviewer noticed but couldn't fully confirm. Hypotheses are inward-facing epistemic record and feed the Hypothesis Log artifact.",
        parameters: {
          type: "object",
          properties: {
            type: { type: "string", enum: ["suspicion", "tension", "avoidance", "contradiction"] },
            text: { type: "string" },
            evidence: { type: "string", description: "What grounds the suspicion." },
            target_node_ids: { type: "array", items: { type: "string" } }
          },
          required: ["type", "text", "evidence"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "propose_experiment",
        description:
          "A concrete action the user could take to upgrade an inferred node to demonstrated, or to test whether an aspirational branch is real. Must target a specific node and a concrete time horizon. Vague 'someday' experiments are not permitted.",
        parameters: {
          type: "object",
          properties: {
            text: { type: "string" },
            target_node_id: { type: "string" },
            time_horizon: { type: "string", enum: ["this-week", "this-month", "this-quarter"] }
          },
          required: ["text", "target_node_id", "time_horizon"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "note_memory",
        description:
          "A cross-session continuity note: an observation about pattern, defensive reflex, or follow-up thread that a future Paar session should pick up. Distinct from hypotheses — memory is about HOW the conversation has gone.",
        parameters: {
          type: "object",
          properties: {
            text: { type: "string" },
            kind: { type: "string", enum: ["observation", "pattern", "follow-up-thread"] },
            node_ref: { type: "string" }
          },
          required: ["text", "kind"]
        }
      }
    }
  ];
}

module.exports = { allBranches, buildScribeTools };
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npm test`
Expected: schemas tests pass; smoke test still passes.

- [ ] **Step 5: Commit**

```bash
git add engine/schemas.js tests/engine/schemas.test.js
git commit -m "Add Scribe tool schemas module"
```

---

## Task 3: Views module — derive `scribeView` from state

**Files:**
- Create: `engine/views.js`
- Create: `tests/engine/views.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/engine/views.test.js`:

```js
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
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npm test`
Expected: Cannot find module `../../engine/views`.

- [ ] **Step 3: Implement `engine/views.js`**

Create `engine/views.js`:

```js
const { TRUNKS } = require("./taxonomy");

function deriveScribeView(state, lastExchange) {
  return {
    lastExchange: {
      user: String(lastExchange?.user || ""),
      paar: String(lastExchange?.paar || "")
    },
    existingNodeIndex: (state.graph?.nodes || []).map(n => ({
      id: n.id,
      label: n.label,
      trunk: n.trunk,
      branch: n.branch || null
    })),
    taxonomy: { trunks: TRUNKS },
    openHypotheses: state.hypotheses || []
  };
}

module.exports = { deriveScribeView };
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npm test`
Expected: views tests pass; previous tests still pass.

- [ ] **Step 5: Commit**

```bash
git add engine/views.js tests/engine/views.test.js
git commit -m "Add view derivation for Scribe"
```

---

## Task 4: `apply.js` — id synthesis + evidenceDetail field

**Files:**
- Modify: `engine/apply.js`
- Create: `tests/engine/apply.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/engine/apply.test.js`:

```js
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
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npm test`
Expected: failures — id synthesis not implemented; evidenceDetail not preserved.

- [ ] **Step 3: Modify `engine/apply.js`**

Replace the `upsertNode` op handler block (the `case "upsertNode":` arm in the switch, currently around lines 19-22) with a version that synthesizes id and accepts evidenceDetail:

```js
        case "upsertNode": {
          const node = op.node || {};
          if (!node.trunk || !node.label) throw new Error("missing node trunk or label");
          if (!node.id) {
            if (!node.branch) throw new Error("missing node id or branch (needed to synthesize id)");
            node.id = synthesizeNodeId(node.trunk, node.branch, node.label);
          }
          upsertNode(state, node);
          applied.push({ ...op, node });
          break;
        }
```

Add a `synthesizeNodeId` helper near the other helpers at the bottom of the file:

```js
function synthesizeNodeId(trunk, branch, label) {
  return [trunk, branch, slug(label)].filter(Boolean).join(".");
}

function slug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
}
```

In the `upsertNode` function (already in the file), add `evidenceDetail` preservation. After the `legs:` block in both the `merged` object and the `created` object, add:

In the `merged` object construction (existing path):

```js
      evidenceDetail: uniqueEvidenceDetail([
        ...(existing.evidenceDetail || []),
        ...(node.evidenceDetail || [])
      ]),
```

In the `created` object construction (new path):

```js
      evidenceDetail: node.evidenceDetail || [],
```

Add the helper at the bottom:

```js
function uniqueEvidenceDetail(items) {
  const seen = new Set();
  const out = [];
  for (const item of items || []) {
    const key = `${item.leg}|${normalize(item.summary)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out.slice(-32);
}
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npm test`
Expected: apply tests pass; all earlier tests still pass.

- [ ] **Step 5: Commit**

```bash
git add engine/apply.js tests/engine/apply.test.js
git commit -m "apply.js: synthesize node id, preserve evidenceDetail"
```

---

## Task 5: Scribe module — translate `tool_calls` to ops

**Files:**
- Create: `engine/scribe.js`
- Create: `tests/engine/scribe.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/engine/scribe.test.js`:

```js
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
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npm test`
Expected: Cannot find module `../../engine/scribe`.

- [ ] **Step 3: Implement `engine/scribe.js`**

Create `engine/scribe.js`:

```js
function toolCallsToOps(toolCalls) {
  return toolCallsToOpsDetailed(toolCalls).ops;
}

function toolCallsToOpsDetailed(toolCalls) {
  const ops = [];
  const errors = [];
  for (const call of toolCalls || []) {
    const name = call?.function?.name;
    let args;
    try {
      args = JSON.parse(call?.function?.arguments || "{}");
    } catch (err) {
      errors.push(`tool ${name || "?"}: invalid arguments JSON (${err.message})`);
      continue;
    }
    try {
      const op = translate(name, args);
      if (op) ops.push(op);
    } catch (err) {
      errors.push(`tool ${name}: ${err.message}`);
    }
  }
  return { ops, errors };
}

function translate(name, args) {
  switch (name) {
    case "upsert_node":     return translateUpsertNode(args);
    case "add_edge":        return translateAddEdge(args);
    case "log_hypothesis":  return translateLogHypothesis(args);
    case "propose_experiment": return translateProposeExperiment(args);
    case "note_memory":     return translateNoteMemory(args);
    default: throw new Error(`unknown tool "${name}"`);
  }
}

function translateUpsertNode(args) {
  const legs = { demonstrated: [], limitation: [], external: [] };
  const evidenceDetail = [];
  for (const item of args.evidence || []) {
    if (!item?.leg || !legs[item.leg]) continue;
    legs[item.leg].push(item.summary);
    evidenceDetail.push({
      leg: item.leg,
      summary: item.summary,
      anchor: item.anchor || null,
      source: item.source || "user_claim"
    });
  }
  return {
    op: "upsertNode",
    node: {
      id: args.id || undefined,
      trunk: args.trunk,
      branch: args.branch,
      label: args.label,
      isAspirational: !!args.is_aspirational,
      legs,
      evidenceDetail,
      refusal: args.refusal || undefined
    }
  };
}

function translateAddEdge(args) {
  if (args.kind === "cross_trunk" && !args.note) {
    throw new Error("cross_trunk requires note");
  }
  return {
    op: "addEdge",
    edge: { source: args.source, target: args.target, kind: args.kind, note: args.note || "" }
  };
}

function translateLogHypothesis(args) {
  return {
    op: "logHypothesis",
    hypothesis: {
      type: args.type,
      text: args.text,
      evidence: args.evidence,
      targetNodeIds: args.target_node_ids || []
    }
  };
}

function translateProposeExperiment(args) {
  return {
    op: "proposeExperiment",
    experiment: {
      text: args.text,
      targetNodeId: args.target_node_id,
      timeHorizon: args.time_horizon
    }
  };
}

function translateNoteMemory(args) {
  return { op: "memory", text: args.text, kind: args.kind, nodeRef: args.node_ref || null };
}

module.exports = { toolCallsToOps, toolCallsToOpsDetailed };
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npm test`
Expected: scribe tests pass; all earlier tests still pass.

- [ ] **Step 5: Commit**

```bash
git add engine/scribe.js tests/engine/scribe.test.js
git commit -m "Add Scribe tool-call translation to op format"
```

---

## Task 6: Provider client — plumb `tools` through `callProviderForEngine`

**Files:**
- Modify: `server.js`

This task does NOT have an isolated test because it's a network-touching path. The Scribe integration test in Task 9 exercises it end-to-end with a stub.

- [ ] **Step 1: Modify `callProviderForEngine` in `server.js` to forward `tools`**

In `server.js`, find `callProviderForEngine` (around line 287). The `fetch` body currently includes `model`, `messages`, `max_tokens`, `temperature`, `stream`. Add `tools` and `tool_choice` forwarding.

Replace the `body: JSON.stringify({ ... })` block inside `callProviderForEngine` with:

```js
    body: JSON.stringify({
      model: resolvedModel,
      messages: toOpenAIChatMessages(payload),
      max_tokens: Math.max(Number(payload.max_tokens || 0), OPENCODE_GO_MIN_MAX_TOKENS),
      temperature: payload.temperature,
      stream: false,
      ...(payload.tools ? { tools: payload.tools } : {}),
      ...(payload.tool_choice ? { tool_choice: payload.tool_choice } : {})
    }),
```

- [ ] **Step 2: Modify the return value of `callProviderForEngine` to surface `tool_calls`**

Find the `return { raw, model, text, reasoningText, usage, latencyMs };` at the end of `callProviderForEngine`. Replace with:

```js
  const toolCalls = raw?.choices?.[0]?.message?.tool_calls || [];

  return {
    raw,
    model: raw?.model || resolvedModel,
    text,
    reasoningText: extractOpenAIReasoning(raw) || "",
    toolCalls,
    usage: raw?.usage || null,
    latencyMs: Date.now() - started
  };
```

- [ ] **Step 3: Loosen the empty-text guard so tool-only responses are allowed**

In `callProviderForEngine`, the block that errors on empty `text`:

```js
  if (!text) {
    const reason = extractOpenAIReasoning(raw) ? " ..." : "";
    const err = new Error(`OpenCode Go returned an empty response.${reason}`);
    err.status = 502;
    err.raw = raw;
    throw err;
  }
```

Replace with:

```js
  const toolCalls = raw?.choices?.[0]?.message?.tool_calls || [];
  if (!text && toolCalls.length === 0) {
    const reason = extractOpenAIReasoning(raw)
      ? " It returned reasoning_content without final content; increase OPENCODE_GO_MIN_MAX_TOKENS or use a non-reasoning model."
      : "";
    const err = new Error(`OpenCode Go returned an empty response.${reason}`);
    err.status = 502;
    err.raw = raw;
    throw err;
  }
```

And delete the now-duplicate `toolCalls` declaration at the bottom of the function (Step 2 above moves it down — keep only one). The final shape: declare `toolCalls` once after the response is parsed, use it in both the empty-guard and the return value.

- [ ] **Step 4: Manual sanity test**

Run: `npm start`
Then in another terminal:

```bash
curl -s -X POST http://localhost:3000/engine/turn \
  -H "Content-Type: application/json" \
  -d '{"message":"hello","state":{}}'
```

Expected: 200 response, same shape as before (the legacy path is unchanged; tools just aren't sent yet by `handleEngineTurn`). No regression.

- [ ] **Step 5: Commit**

```bash
git add server.js
git commit -m "server.js: plumb tools and tool_calls through provider call"
```

---

## Task 7: Scribe agent — end-to-end call wrapper

**Files:**
- Modify: `engine/scribe.js`
- Modify: `tests/engine/scribe.test.js`

- [ ] **Step 1: Write the failing test**

Append to `tests/engine/scribe.test.js`:

```js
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
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npm test`
Expected: `runScribe is not a function`.

- [ ] **Step 3: Implement `runScribe` in `engine/scribe.js`**

Append to `engine/scribe.js`:

```js
const { buildScribeTools } = require("./schemas");

async function runScribe(scribeView, { providerCall, model, maxTokens = 1500, temperature = 0.3 }) {
  const tools = buildScribeTools();
  const system = buildScribeSystem();
  const userPayload = buildScribeUserMessage(scribeView);

  const result = await providerCall({
    model,
    system,
    messages: [{ role: "user", content: userPayload }],
    tools,
    tool_choice: "auto",
    max_tokens: maxTokens,
    temperature
  });

  const rawToolCalls = result.toolCalls || [];
  const { ops, errors } = toolCallsToOpsDetailed(rawToolCalls);
  return {
    ops,
    errors,
    rawToolCalls,
    model: result.model,
    usage: result.usage || null,
    latencyMs: result.latencyMs || null,
    reasoningText: result.reasoningText || ""
  };
}

function buildScribeSystem() {
  return [
    "You are the Scribe. You read the latest exchange in a Paar interview and emit typed tool calls that update the skill graph, hypotheses, experiments, and cross-session memory.",
    "Voice rules do not apply to you — you produce no prose for the user. You only emit tool calls.",
    "Each trunk represents a different KIND of thing. Misfiling a node into the wrong trunk breaks the combinatorial thesis. Re-read the tool descriptions if unsure.",
    "Use ids from existing_node_index when updating; omit id when creating.",
    "If the exchange does not warrant any updates, emit no tool calls."
  ].join("\n\n");
}

function buildScribeUserMessage(view) {
  const idx = (view.existingNodeIndex || [])
    .map(n => `- ${n.id} [${n.trunk}/${n.branch || "?"}]: ${n.label}`)
    .join("\n") || "(none yet)";
  const hyp = (view.openHypotheses || [])
    .map(h => `- (${h.type}) ${h.text}`)
    .join("\n") || "(none)";
  const trunks = (view.taxonomy?.trunks || [])
    .map(t => `${t.id}: ${t.branches.join(", ")}`)
    .join("\n");

  return [
    "Latest exchange:",
    `USER: ${view.lastExchange?.user || ""}`,
    `PAAR: ${view.lastExchange?.paar || ""}`,
    "",
    "Taxonomy (trunk: branches):",
    trunks,
    "",
    "Existing node index:",
    idx,
    "",
    "Open hypotheses:",
    hyp,
    "",
    "Analyze the latest exchange and emit tool calls for any nodes, edges, hypotheses, experiments, or memory notes warranted. Use existing node ids when updating."
  ].join("\n");
}

module.exports.runScribe = runScribe;
module.exports.buildScribeSystem = buildScribeSystem;
module.exports.buildScribeUserMessage = buildScribeUserMessage;
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npm test`
Expected: scribe tests pass (including new `runScribe` test); all earlier tests still pass.

- [ ] **Step 5: Commit**

```bash
git add engine/scribe.js tests/engine/scribe.test.js
git commit -m "Add runScribe end-to-end wrapper"
```

---

## Task 8: Tick module — construction, merge, persistence

**Files:**
- Create: `engine/tick.js`
- Create: `tests/engine/tick.test.js`

- [ ] **Step 1: Write the failing test**

Create `tests/engine/tick.test.js`:

```js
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
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npm test`
Expected: Cannot find module `../../engine/tick`.

- [ ] **Step 3: Implement `engine/tick.js`**

Create `engine/tick.js`:

```js
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const TRACE_DIR = path.join(__dirname, "..", ".paar-traces");

function buildTick({ userMessage, state, sessionId = "default" }) {
  return {
    tickId: randomUUID(),
    ts: new Date().toISOString(),
    sessionId,
    userMessage: { content: String(userMessage || ""), ts: Date.now() },
    state: { turnCountBefore: state?.session?.turnCount || 0 }
  };
}

function mergeOps(legacyOps, scribeOps) {
  const out = [];
  const divergence = { upserts: [] };
  const scribeUpserts = new Map();

  for (const op of scribeOps || []) {
    if (op.op === "upsertNode") {
      const id = op.node?.id || synthesizeNodeId(op.node);
      scribeUpserts.set(id, op);
    }
  }

  for (const op of legacyOps || []) {
    if (op.op === "upsertNode") {
      const id = op.node?.id || synthesizeNodeId(op.node);
      if (scribeUpserts.has(id)) {
        divergence.upserts.push({ id, legacy: op, scribe: scribeUpserts.get(id) });
        continue;
      }
    }
    out.push(op);
  }
  out.push(...(scribeOps || []));

  return { ops: out, divergence };
}

function synthesizeNodeId(node) {
  if (!node) return "";
  return [node.trunk, node.branch, slug(node.label)].filter(Boolean).join(".");
}

function slug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
}

async function persistTick(tick) {
  await fs.mkdir(TRACE_DIR, { recursive: true });
  const file = path.join(TRACE_DIR, `${tick.ts.replace(/[:.]/g, "-")}-${tick.tickId.slice(0, 8)}.tick.json`);
  await fs.writeFile(file, JSON.stringify(tick, null, 2));
  return file;
}

module.exports = { buildTick, mergeOps, persistTick };
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `npm test`
Expected: tick tests pass; all earlier tests still pass.

- [ ] **Step 5: Commit**

```bash
git add engine/tick.js tests/engine/tick.test.js
git commit -m "Add Tick construction, op merge, and persistence"
```

---

## Task 9: Wire Scribe into `handleEngineTurn` behind a feature flag

**Files:**
- Modify: `server.js`

This task wires the Scribe into the live turn-handler. Tests exist at the unit level (Tasks 5, 7, 8); end-to-end verification is manual against a live provider.

- [ ] **Step 1: Add the feature flag, imports, and the Scribe call to `handleEngineTurn`**

In `server.js`:

1. Near the other `const` config declarations near the top (around line 15), add:

```js
const SCRIBE_ENABLED = process.env.PAAR_SCRIBE_ENABLED === "1";
```

2. At the top of `server.js` with the other `require` calls, add:

```js
const { deriveScribeView } = require("./engine/views");
const { runScribe } = require("./engine/scribe");
const { buildTick, mergeOps, persistTick } = require("./engine/tick");
```

3. Inside `handleEngineTurn`, after the existing legacy path computes `applied` and constructs `stateAfter` but BEFORE the call to `writeRun`, splice in:

Find this block (around line 159-167):

```js
    const parse = parseOps(providerResult.text);
    const applied = applyOpsToState(stateBefore, parse.ops);
    const stateAfter = applied.state;
    stateAfter.transcript.push({
      role: "paar",
      content: parse.spoken,
      raw: providerResult.text,
      ts: Date.now()
    });
```

Replace with:

```js
    const parse = parseOps(providerResult.text);
    let opsToApply = parse.ops;
    let scribeResult = null;
    let mergeResult = null;
    const tick = buildTick({ userMessage: message, state: stateBefore });

    if (SCRIBE_ENABLED) {
      try {
        const scribeView = deriveScribeView(stateBefore, {
          user: message,
          paar: parse.spoken
        });
        scribeResult = await runScribe(scribeView, {
          providerCall: async (req) => callProviderForEngine(req, provider),
          model
        });
        mergeResult = mergeOps(parse.ops, scribeResult.ops);
        opsToApply = mergeResult.ops;
      } catch (scribeErr) {
        console.warn("Scribe run failed, falling back to legacy ops:", scribeErr.message);
        scribeResult = { error: scribeErr.message };
      }
    }

    const applied = applyOpsToState(stateBefore, opsToApply);
    const stateAfter = applied.state;
    stateAfter.transcript.push({
      role: "paar",
      content: parse.spoken,
      raw: providerResult.text,
      ts: Date.now()
    });

    tick.paarText = parse.spoken;
    tick.legacyOps = parse.ops;
    tick.scribe = scribeResult;
    tick.merge = mergeResult;
    tick.applied = applied.applied;
    tick.rejected = applied.rejected;
    await persistTick(tick).catch(err => console.warn("Tick persist failed:", err.message));
```

- [ ] **Step 2: Sanity-run with the flag off (default)**

Run: `npm start`
Then:

```bash
curl -s -X POST http://localhost:3000/engine/turn \
  -H "Content-Type: application/json" \
  -d '{"message":"I am an exceptional creator","state":{}}' | head -c 400
```

Expected: a 200 response identical in shape to today; no Scribe call made; no `.tick.json` file written.

- [ ] **Step 3: Sanity-run with the flag on**

Stop the server. Restart with the flag:

```bash
PAAR_SCRIBE_ENABLED=1 npm start
```

(PowerShell: `$env:PAAR_SCRIBE_ENABLED = "1"; npm start`)

Then the same `curl` as Step 2.

Expected: 200 response; a new `.tick.json` file appears in `.paar-traces/`. Open it: it should contain `legacyOps`, `scribe.ops`, `merge.ops`, `applied`, `rejected`. The Scribe ops should be tool-call-derived `upsertNode` ops with `evidenceDetail` arrays.

- [ ] **Step 4: Verify divergence logging works**

Send a follow-up turn that probes a node both paths will try to upsert:

```bash
curl -s -X POST http://localhost:3000/engine/turn \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me about my tunnel vision pattern","state":{...prior state...}}'
```

Open the resulting `.tick.json`. Inspect `merge.divergence.upserts[]`. If both paths upserted the same id, divergence should be recorded with `{id, legacy, scribe}` entries. If empty, take note — it means the paths agreed (or that one path didn't upsert at all).

- [ ] **Step 5: Commit**

```bash
git add server.js
git commit -m "Wire Scribe into handleEngineTurn behind PAAR_SCRIBE_ENABLED"
```

---

## Task 10: Documentation — flag, traces, divergence

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Add a section describing the Scribe and the feature flag**

Open `README.md`. Find a sensible insertion point near where running the server is described. Add:

```markdown
## Scribe (experimental)

Paar can run a second model call after each turn — the Scribe — which emits
structured tool calls (`upsert_node`, `add_edge`, `log_hypothesis`,
`propose_experiment`, `note_memory`) into the graph instead of relying on the
single-agent JSON-ops block. The Scribe is the first step of the multi-agent
migration described in `docs/superpowers/specs/2026-05-14-paar-multi-agent-design.md`.

Enable with:

```
PAAR_SCRIBE_ENABLED=1 npm start
```

When enabled, each turn writes a `*.tick.json` file to `.paar-traces/`
containing the legacy ops, the Scribe ops, the merge result (with divergence
log), and the final applied/rejected ops. Use these to evaluate whether the
Scribe is reliable enough to retire the legacy json-ops path.
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "README: document the Scribe feature flag"
```

---

## Self-review notes (resolved during planning)

- **Spec coverage:**
  - §3 architecture (Interviewer/Coach/Scribe roles) — covered partially. Only Scribe is wired in this plan; Coach and Interviewer split are deferred to subsequent plans per migration §9.
  - §4 Tick substrate — covered in Tasks 8–9, minimal form (Coach/Interviewer views not used yet).
  - §6 tool schemas — Tasks 2 and 5 implement all five tools.
  - §6.1 evidence schema with leg/summary/anchor/source — Tasks 2, 4, 5.
  - §6.2 cross_trunk vs same_trunk — Tasks 2 and 5.
  - §6.5 note_memory kind enum — Tasks 2 and 5.
  - §7 Coach directive — explicitly deferred (mentioned in plan body).
  - §9 migration Step 1 — this whole plan. Steps 2 (Coach) and 3 (Portfolio) are separate plans.
  - §10 Tick-as-trace — Task 8 (`persistTick`).
  - §11 open question on branch enum membership — out of scope; schema enforces whatever is in `taxonomy.js`.

- **Placeholder scan:** no `TBD`/`TODO`/`fill in` strings remain. All code blocks are concrete.

- **Type consistency:**
  - `toolCallsToOps` / `toolCallsToOpsDetailed`: declared in Task 5, used in Task 5 and 7. Names consistent.
  - `runScribe(scribeView, { providerCall, model, ... })`: signature consistent between Tasks 7 and 9.
  - `mergeOps(legacyOps, scribeOps)`: signature consistent between Tasks 8 and 9.
  - `buildTick({ userMessage, state, sessionId? })`: consistent between Tasks 8 and 9.
  - `deriveScribeView(state, lastExchange)`: consistent between Tasks 3 and 9.
  - `synthesizeNodeId`: defined in both `engine/apply.js` (Task 4) and `engine/tick.js` (Task 8). Intentional duplication — tick needs it for divergence detection without depending on apply.js. Acceptable for now; refactor when more callers appear.
