# Paar Multi-Agent Engine — Design Spec

*Status: draft for review · Supersedes the single-agent assumption in `docs/paar_v1_spec.md` §4; all product-level commitments in that spec remain authoritative.*

---

## 1. Why redesign

The current engine is one model call per turn doing four jobs at once: interviewer, director (move selection / stopping rule / pacing), analyst (graph writes), and memory keeper. Trace evidence from `.paar-traces/` shows the cost of that overload:

- **Reasoning bloat.** `reasoningText` in every trace is 5–10× the size of the visible turn. Most of it is the model arguing with itself about move choice, branch placement, node-id invention, and JSON-ops formatting — not about the user.
- **Note quality is uneven.** In `2026-05-15T00-51-34` the node `skills.design.tunnel-vision` shipped with four limitations, one external reference, and **zero demonstrated** entries — because the same model running an interview is bucketing in-conversation evidence into the wrong leg slots. The three-leg confidence tier becomes noisy.
- **Node ID drift.** Within a single session: `abilities.cognitive.technology-hacking`, `skills.design.tunnel-vision`, `work.diligence.admin-followthrough` — three different naming patterns, one of which uses `work` while the taxonomy says `work-styles`. No agent owns the schema.
- **Move discipline wobbles mid-turn.** Trace `2026-05-15T00-28-42` visibly considers Falsifiability, then Comparison, then both, then commits. That is the model arguing director-vs-interviewer while trying to be the interviewer.

The whitespace bug is fixed. These remaining failures are architectural, not parser-level.

## 2. Design principles

1. **One job per agent.** Each model call has a single contract. Voice, direction, analysis, and synthesis stop competing inside one prompt.
2. **Schema discipline lives at the API boundary.** The analyst's outputs are typed tool calls with required-field validation, not free-form JSON in a code fence. Failure modes that today survive a lenient parser become schema rejections.
3. **State is the durable truth; ticks carry the ephemera.** No new message bus. Per-turn artifacts live on a `Tick` object that gets persisted as one trace file per turn.
4. **Hot-path latency belongs to the interviewer.** The agent the user is waiting on streams first. Everything else runs around it.
5. **The ontology of trunks is load-bearing.** The combinatorial thesis only works if Knowledge nodes are distinct from Skill nodes from Ability nodes. The schema enforces trunk identity; tool descriptions remind the model what *kind* of thing each trunk holds.

## 3. Architecture

Three agents in V1, with a fourth scheduled for end-of-session:

| Agent | Role | When | Model sensitivity |
|---|---|---|---|
| **Interviewer** | Conversational turn only. No JSON, no taxonomy mapping, no graph writes. | Hot path; streams to UI. | Voice quality matters most. |
| **Coach** | Reads state, hands the Interviewer a one-line directive: next move, target node, checkpoint flag, rationale. | Before each Interviewer turn. | Small/fast model is appropriate. |
| **Scribe** | Reads the latest exchange, emits typed tool calls that update the graph, hypotheses, experiments, and memory. | After each user→Paar exchange, async. | Tool-call reliability matters most. |
| **Portfolio** *(later)* | Produces the five output artifacts. | Once, on session wrap. | One-shot; not online during interview. |

The Portfolio agent is out of scope for the first migration step but the data model is built to feed it cleanly.

## 4. The Tick — substrate

A `Tick` represents one turn of conversation. It is the unit of orchestration and the unit of trace persistence. Durable state (graph, hypotheses, experiments, memory, transcript) is unchanged in shape and lives in the existing state object. The Tick carries everything ephemeral.

```
Tick {
  tickId:    uuid
  ts:        ISO timestamp
  sessionId: string

  // Set by orchestrator at tick start
  userMessage: { content: string, ts: number }
  views: {
    coachView:       CoachView
    interviewerView: InterviewerView
    scribeView:      ScribeView
  }

  // Written by Coach
  directive: Directive

  // Written by Interviewer (streams)
  paarText: string

  // Written by Scribe (async)
  toolCalls: ToolCall[]         // raw tool calls as returned by the provider
  coachHint?: string            // optional note for the next tick's Coach

  // Resolved at end-of-tick
  applied:  Op[]
  rejected: { op: Op, error: string }[]
}
```

Each view is derived from state at tick start, so each agent only sees what it needs:

```
CoachView {
  nodeSummaries:        Array<{ id, label, trunk, branch, legCoverage }>
  moveHistory:          Move[-10]
  turnCount:            number
  turnsSinceCheckpoint: number
  openHypotheses:       Hypothesis[]
  refusedNodes:         NodeRef[]
}

InterviewerView {
  recentTranscript: TranscriptEntry[-12]
  directive:        Directive          // from Coach this tick
  currentFocus:     Focus | null
  voiceRules:       string             // static
}

ScribeView {
  lastExchange:       { user: string, paar: string }
  existingNodeIndex:  Array<{ id, label, trunk, branch }>
  taxonomy:           TrunkBranchEnum  // canonical
  openHypotheses:     Hypothesis[]     // to avoid duplicates
}
```

## 5. Within-tick lifecycle

Ordering is forced by data dependencies:

1. Orchestrator opens `Tick`. Appends user message to `state.transcript`, increments `state.session.turnCount`.
2. Orchestrator derives the three views from state.
3. **Coach** runs. Reads `coachView` + `userMessage`. Writes `directive`.
4. **Interviewer** runs. Reads `interviewerView` + `directive`. Streams `paarText` to UI.
5. User sees the response. The tick continues in the background.
6. Orchestrator finalizes `scribeView.lastExchange` with the user turn and the now-complete `paarText`.
7. **Scribe** runs. Reads the finalized `scribeView`. Emits tool calls.
8. Orchestrator translates tool calls into the existing op format and applies them via `applyOpsToState`. Records `applied` / `rejected`.
9. Appends Paar's turn to `state.transcript`.
10. Tick is frozen and persisted to `.paar-traces/`.

**Cross-tick.** `coachHint` from tick N is read into tick N+1's `coachView`. If the Scribe is still running when the next user message arrives, the orchestrator blocks briefly with a soft timeout, then runs the next Coach with last-known state and a `scribeLag: true` flag. Do not optimize this until traces show it matters.

## 6. The Scribe — tool schemas

The Scribe is given five tools. Tool descriptions sent to the model are included here verbatim so the contract is one place.

### 6.1 `upsert_node`

> Create a new node or update an existing one. Each trunk represents a fundamentally different *kind* of thing: Abilities are natural capacities, Skills are learned craft, Knowledge is content expertise, Work Styles are how the person operates, Interests are what they move toward, Contexts are environments where they thrive. Misfile a node into the wrong trunk and the combinatorial thesis breaks. Use this only when you have at least one piece of evidence to attach.

**Parameters:**

```json
{
  "type": "object",
  "properties": {
    "id":     { "type": "string",
                "description": "Required only when updating an existing node. Use an id from the existing_node_index in your context. Omit when creating a new node — the server will generate one from trunk/branch/label." },
    "trunk":  { "type": "string",
                "enum": ["abilities", "skills", "knowledge", "work-styles", "interests", "contexts"] },
    "branch": { "type": "string",
                "description": "Must be one of the valid branches for the chosen trunk. The taxonomy is in your context.",
                "enum": "<flat enum of all valid trunk.branch values; built at server startup from engine/taxonomy.js>" },
    "label":  { "type": "string",
                "description": "Free-form leaf-node name in the user's framing where possible." },
    "is_aspirational": { "type": "boolean", "default": false },
    "evidence": {
      "type": "array",
      "minItems": 1,
      "description": "At least one evidence item. Every item must carry an explicit leg classification.",
      "items": {
        "type": "object",
        "properties": {
          "leg":     { "type": "string",
                       "enum": ["demonstrated", "limitation", "external"],
                       "description": "demonstrated = concrete instance under real conditions. limitation = honest gap, failure, or avoidance. external = comparison to another person, benchmark, or context where the skill was tested against others." },
          "summary": { "type": "string", "description": "The canonical phrasing of the evidence in <=180 chars." },
          "anchor":  { "type": "string", "description": "The user's actual words when available; the interviewer's observation otherwise. Quoted as faithfully as possible." },
          "source":  { "type": "string",
                       "enum": ["user_claim", "user_quote", "interviewer_observation", "artifact"],
                       "description": "user_claim = the user asserted it. user_quote = captured verbatim. interviewer_observation = Paar's observation about how the user answered (e.g., shifted question, used superlatives, polished-then-defensive). artifact = drawn from an uploaded document (V1.1)." }
        },
        "required": ["leg", "summary", "source"]
      }
    },
    "refusal": {
      "type": "object",
      "description": "Optional. Set when the user declined to engage with the probe on this node.",
      "properties": {
        "count": { "type": "integer", "minimum": 1 },
        "notes": { "type": "string" }
      },
      "required": ["count"]
    }
  },
  "required": ["trunk", "branch", "label", "evidence"]
}
```

**Server reconciliation:**

- If `id` is provided, server updates that node. New evidence items are appended (deduped against existing legs by normalized text).
- If `id` is absent, server computes `id = slug(trunk + "." + branch + "." + label)`. If that id already exists, server treats it as an update on the existing node. Slug collisions become merges.
- `confidence` is recomputed on every write from the post-merge legs.
- The legacy flat-array leg shape in `state.graph.nodes[].legs` is preserved: server buckets evidence items into `demonstrated[]`, `limitation[]`, `external[]` by their `leg` field. Anchors and sources are stored alongside on a parallel `evidenceDetail[]` field for the Hypothesis Log and Written Narrative to consume.

### 6.2 `add_edge`

> Declare a relationship between two nodes. Cross-trunk edges are first-class — they represent the combinatorial value (e.g., a Knowledge × Skill combination that is rare in combination). Same-trunk edges are weaker signal and should be used sparingly.

**Parameters:**

```json
{
  "type": "object",
  "properties": {
    "source": { "type": "string", "description": "Source node id from existing_node_index." },
    "target": { "type": "string", "description": "Target node id from existing_node_index." },
    "kind":   { "type": "string",
                "enum": ["cross_trunk", "same_trunk"],
                "description": "cross_trunk = source and target trunks differ. same_trunk = same trunk." },
    "note":   { "type": "string",
                "description": "Required for cross_trunk edges. Why is this combination notable?" }
  },
  "required": ["source", "target", "kind"],
  "allOf": [
    { "if": { "properties": { "kind": { "const": "cross_trunk" } } },
      "then": { "required": ["note"] } }
  ]
}
```

Server validates that `source.trunk !== target.trunk` when `kind === "cross_trunk"`. Mismatch is a rejected op.

### 6.3 `log_hypothesis`

> Record a suspicion, tension, avoidance pattern, or contradiction the interviewer noticed but could not fully confirm. Hypotheses are the inward-facing epistemic record. They feed the Hypothesis Log artifact and can become probes in later sessions.

**Parameters:**

```json
{
  "type": "object",
  "properties": {
    "type":             { "type": "string",
                          "enum": ["suspicion", "tension", "avoidance", "contradiction"] },
    "text":             { "type": "string", "description": "What you suspect." },
    "evidence":         { "type": "string", "description": "What grounds the suspicion — required." },
    "target_node_ids":  { "type": "array", "items": { "type": "string" }, "description": "Nodes this hypothesis bears on, if any." }
  },
  "required": ["type", "text", "evidence"]
}
```

Today's free-form `type` becomes an enum. `evidence` becomes required.

### 6.4 `propose_experiment`

> A concrete action the user could take next week / this month / this quarter to upgrade an inferred node to demonstrated, or to test whether an aspirational branch is real. Prevents the tool from being terminal-and-reflective. Vague "someday" experiments are not permitted by the schema.

**Parameters:**

```json
{
  "type": "object",
  "properties": {
    "text":           { "type": "string" },
    "target_node_id": { "type": "string", "description": "Required — every experiment targets a specific node." },
    "time_horizon":   { "type": "string", "enum": ["this-week", "this-month", "this-quarter"] }
  },
  "required": ["text", "target_node_id", "time_horizon"]
}
```

### 6.5 `note_memory`

> A cross-session continuity note: an observation about pattern, defensive reflex, or follow-up thread that a future Paar session should pick up on. Distinct from hypotheses (which are claims about the user) — memory is about how the conversation has gone.

**Parameters:**

```json
{
  "type": "object",
  "properties": {
    "text":     { "type": "string" },
    "kind":     { "type": "string",
                  "enum": ["observation", "pattern", "follow-up-thread"] },
    "node_ref": { "type": "string" }
  },
  "required": ["text", "kind"]
}
```

## 7. The Coach — directive contract

The Coach reads `coachView` + the current `userMessage` and emits exactly one directive. In V1 the Coach is implemented as a single tool call (`emit_directive`) to keep the wire format symmetric with the Scribe.

**Directive shape:**

```json
{
  "move":              "evidence | origin | comparison | transferability | cost | obsolescence | falsifiability | avoidance | contradiction | null",
  "target": {
    "trunk":  "abilities | skills | knowledge | work-styles | interests | contexts | null",
    "branch": "string | null",
    "nodeId": "string | null"
  },
  "rationale":         "string (<=200 chars; internal, never shown to user)",
  "checkpoint":        "boolean",
  "notes":             "string | null"
}
```

**Initial coach behavior (V1):**

- `move` selection follows the threat-escalation rule from `paar_v1_spec.md` §5.1: open with Evidence and Origin, mid-session use Comparison and Transferability, deploy Falsifiability / Avoidance / Contradiction late.
- `checkpoint: true` when `turnCount >= 10` OR `turnsSinceCheckpoint >= 8`. Interviewer treats `checkpoint: true` as a hard cue to offer a synthesis-and-stop before any new probe.
- `notes` is the field that surfaces structural facts the Interviewer should weave in: "this node has limitation but no external — push for comparison," or "user has refused twice on this branch — note refusal pattern and move."

**Stub fallback:** If the Coach is not yet wired (during migration), orchestrator emits a degenerate directive: `{ move: null, target: lastFocus, rationale: "coach not yet enabled", checkpoint: turnCount >= 10, notes: null }`. The Interviewer is told to read this and behave as it does today.

## 8. The Interviewer — contract

The Interviewer prompt collapses to:

- Voice rules (full §4.2 of the V1 spec).
- The directive from this tick.
- Recent transcript window.
- One instruction: produce 2–4 sentences of prose. No JSON. No taxonomy. No tool calls.

The Interviewer never writes to state. Everything epistemic is the Scribe's job.

**Output:** one streamed text response. That's it.

## 9. Migration path

The substrate is designed for incremental adoption. Each step is testable in isolation.

**Step 1 — Scribe split (highest leverage).**
- Introduce `Tick`. Orchestrator constructs scribeView, runs the Scribe as a second model call after the existing single-agent response.
- Existing agent continues to emit json-ops; Scribe's tool calls are translated into the same op format and applied alongside. Reject the existing agent's ops in favor of Scribe's when they target the same node (Scribe is source of truth).
- Once Scribe is stable, remove json-ops emission from the single-agent prompt. Single agent becomes the Interviewer in spirit, still doing some Coach work informally.

**Step 2 — Coach split.**
- Add the Coach as a third model call before the Interviewer. Initially the Coach is a thin wrapper: read state, pick a move, emit directive. Use a cheap/fast model.
- Strip the Coach's responsibilities out of the Interviewer prompt: no more move-selection language, no more stopping-rule heuristics. The Interviewer just executes the directive.

**Step 3 — Portfolio agent.**
- Wire end-of-session synthesis to a dedicated Portfolio agent that produces the five artifacts from the (now well-structured) state.

Steps 1 and 2 can ship and stabilize independently. Step 3 doesn't block the interview-time architecture.

## 10. Trace format

The Tick is the persisted unit. `.paar-traces/<ts>-<tickId>.json` contains the full Tick object (views, directive, paarText, toolCalls, applied, rejected). This replaces today's per-call trace format and gives a single artifact per turn that is easy to inspect or replay.

`reasoningText` from each agent is preserved on the Tick under `agentReasoning.{coach,interviewer,scribe}` for trace analysis, behind the existing `PAAR_LOG_REASONING` flag.

## 11. Open questions

1. **Branch enum membership.** The current `engine/taxonomy.js` lists branches per trunk but `docs/paar_v1_spec.md` §11 acknowledges the major-branch taxonomy is unresolved. The schema enforces *whatever* enum is loaded, but the membership itself needs a content-design pass — particularly for Knowledge (`knowledge.industry` vs `knowledge.functional` is ambiguous) and Contexts (the current six branches are a guess).
2. **Coach latency budget.** Spec assumes Coach + Interviewer can run sequentially and still feel snappy. If Coach round-trip is >1.5s, consider running Coach against the *previous* user message during user-typing time, treating the directive as speculative. Defer until measured.
3. **Scribe staleness when async.** The "next Coach runs with `scribeLag: true`" fallback is unverified. Need to see whether real Scribe latency creates user-visible inconsistency or if the soft timeout is sufficient.
4. **Tool-call cost at scale.** The Scribe runs every turn. Probe responses showed strong prompt caching on DeepSeek (256 cached tokens out of 381 on a fresh request) and reasonable token volumes across all three providers. Worth confirming with production traces that Scribe cost is acceptable; if not, the Scribe can be debounced to run every 2 turns at the cost of slower graph updates.
5. **Migration risk of replacing existing op emission.** Step 1 keeps both paths running side by side initially. Decision point: how many turns of overlap before we trust the Scribe enough to remove the legacy json-ops path? Suggested heuristic: when Scribe-vs-legacy op divergence falls below ~10% of upserts for 3 consecutive sessions.

## 12. Non-goals (explicit)

- **Not a general agent framework.** The Tick is for Paar's turn loop, not a reusable multi-agent infra.
- **Not a message bus.** Agents do not directly talk to each other. They read views and write to the Tick. The orchestrator routes.
- **Not a new state model.** `state.graph.nodes[].legs` keeps its existing three-array shape. The Scribe's evidence-array schema is for input discipline; server reconciles to legacy shape on apply.
- **Not a UI change.** The existing skill-graph rendering consumes the same state shape. UI work to surface anchors, refusals, and edge kinds is a separate spec.
- **Not a model-selection decision.** Which models go in which agent role is left open and should be decided from production trace cost/quality, not from probe data.

---

*Next step after approval: invoke `writing-plans` to produce the implementation plan.*
