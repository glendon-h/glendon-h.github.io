# Paar Phase 3: Async Scribe Cutover + Provider-Agnostic Caching — Design

**Status:** Approved for planning
**Date:** 2026-06-11
**Branch:** `scribe-cutover`
**Predecessor:** `2026-06-11-paar-phase2-provider-layer-design.md` (provider layer)
**Parent architecture:** `2026-05-14-paar-multi-agent-design.md` (the Tick / one-job-per-agent migration)

## 1. Goal

Make the Scribe the sole graph writer, run it **asynchronously** so the user only ever
waits on the interviewer, and add **provider-agnostic prompt caching** — without
degrading interview quality. This completes Step 1 of the multi-agent migration
("remove json-ops emission from the single-agent prompt") and corrects the
implementation to match the spec's hot-path principle ("latency belongs to the
interviewer; everything else runs around it").

It also **unifies two divergent engines**: the live browser interview is migrated
onto the server engine (which alone has the Scribe), so the improvements actually
reach users instead of only the eval path. Demo mode stays client-side. The
migration preserves Paar's local-first guarantees: state stays in the browser and
server-side persistence becomes opt-in (§3.6).

## 2. Motivation (evidence)

A 10-turn synthetic session (Marie Curie, age 30, via `npm run synth`) plus a code
trace established:

- **The legacy json-ops path is vestigial.** The interviewer's json-ops upserts use an
  incompatible schema (`node` is a *string*; flat `label`/`status`/`note`) while the
  Scribe emits rich objects (`node.id`, `legs`, `evidenceDetail` with verbatim
  anchors). All 17 final nodes came from the Scribe; the legacy upserts were dropped
  at apply.
- **The divergence guard is structurally dead.** `mergeOps` keys divergence on
  `op.node?.id`, which legacy ops never have → divergence reads empty every turn. The
  spec's retire-gate ("divergence < 10% for 3 sessions") is unmeasurable and would
  falsely report "safe" forever. There is no quality being protected by keeping
  json-ops.
- **The Scribe is run synchronously**, blocking the interviewer's response on a second
  model call the user cannot see (~3s of dead latency per turn).
- **Move discipline did not wobble.** The single interviewer ran five distinct,
  escalating sobering moves and offered a well-timed checkpoint, so the Coach split is
  *not* the urgent next step — finishing Step 1 cleanly is.
- **No session-termination discipline.** After a clean synthesis the interviewer kept
  answering farewells and writing low-value graph ops (turns 7–10).
- **Caching is unused.** `providers/anthropic.js` never sets `cache_control`; the
  interviewer system prompt mutates every turn (live turn count baked into the body),
  so even automatic prefix caching cannot hit. Interviewer turns are input-dominated
  (~1697 input vs 90 output tokens), so this is the single largest cost lever.
- **The browser runs a second, divergent engine.** The live interview path in `js/`
  (`js/app.js#liveTurn`, `js/paar.js` with its own `buildSystemPrompt`/`parseOps`,
  `js/taxonomy.js`, `js/moves.js`) reimplements prompt-building, json-ops parsing, and
  op application client-side and calls `/v1/messages` as a dumb model proxy — it
  **never touches the Scribe**. All Scribe / evidence-anchor / provider work lives in
  the *server* engine (`engine/*`, `/engine/turn`), exercised only by `workbench.html`
  and the synth harness. The two have drifted; the live product still runs the legacy
  single-agent path. Improving the server engine alone would not reach real users.

## 3. Architecture

### 3.0 Unify on the server engine (foundation)

The live browser interview currently does not use the server engine at all:
`js/app.js#liveTurn` builds the prompt with `js/paar.js#buildSystemPrompt`, calls
`/v1/messages` as a raw model proxy, parses json-ops with `js/paar.js#parseOps`, and
applies them with `js/app.js#applyOps` — a complete client-side reimplementation with
no Scribe. This cutover therefore *first* migrates the live path onto the server engine:

- The browser's live turn calls `/engine/interview` then `/engine/scribe` (the
  orchestration in §3.3) instead of `/v1/messages`.
- The client-side **live-path** engine duplication is removed: `liveTurn`'s use of the
  client `buildSystemPrompt`/`parseOps`, and the `js/taxonomy.js` / `js/moves.js` mirrors
  if they become unused.
- **Demo mode stays client-side.** Demo mode exists for when no server is present
  (static hosting). It runs a scripted `DEMO_SCRIPT` with no model call, and must keep a
  minimal client-side op-application path. The client engine shrinks to *demo-only*; it
  is not deleted wholesale.
- `workbench.html` and the synth harness already use the server engine; they update from
  `/engine/turn` to the split endpoints and keep working.

This is what makes the Scribe, caching, and async actually reach users rather than only
the eval path.

### 3.1 Two stateless endpoints

`/engine/turn` is retired and replaced by two endpoints, each a pure function
`(state, input) → result`. The server holds no in-flight job state; the **client**
(local-first, owns all state) orchestrates.

```
POST /engine/interview {message, state, model?}
  → { text, model, usage, latencyMs, stateAfter }      # transcript + session.turnCount updated

POST /engine/scribe {exchange, state, model?}
  → { ops, sessionComplete, usage, latencyMs, stateAfter }   # graph/hypotheses/etc. updated
```

`exchange` is `{ user, paar }` — the user message and the interviewer's reply for the
turn being recorded.

### 3.2 Disjoint state slices

The two agents write **non-overlapping** parts of state, which is what makes async
application conflict-free:

| Slice | Owner |
|---|---|
| `transcript`, `session.turnCount` | Interviewer |
| `graph.nodes`, `graph.edges`, `hypotheses`, `experiments`, `memory`, `session.currentFocus`, `session.moveHistory` | Scribe |

The client applies each result to its own state independently; no merge step exists.

### 3.3 Client orchestration & Scribe serialization

```
user submits answer
  → POST /engine/interview            (await; this is the only wait)
  render reply, append to transcript  ← user unblocked
  → POST /engine/scribe               (enqueued; not awaited by the UI)
  …user reads / types / may submit the next turn…
  ← scribe ops land → apply to graph
```

- **Interviewer calls are never queued** — the conversation never waits on the Scribe.
- **Scribe calls are serialized**: call N+1 does not send until call N's ops are merged
  into local state. This prevents two Scribe runs from both believing a node is absent
  and forking the graph (the same failure class as the dead id-collision check). If the
  user races several turns ahead, the interviewer keeps pace while the Scribe queue
  drains behind it (the spec's `scribeLag` scenario, handled in the client).

### 3.4 focus / move / session-end recorded by the Scribe

`focus` and `move` ops were emitted only by legacy json-ops; the UI
(`js/app.js` current-focus + recent-moves, `js/artifacts.js` move history) consumes
them. They are re-homed to the Scribe as **descriptive recording** (what move Paar just
made; which node was in focus) — distinct from the Coach's future **directive** role
(deciding the move pre-turn). The same Scribe pass sets `sessionComplete: true` when the
exchange is a wrap/close.

Mechanism: extend the Scribe's tool set with a single session-process tool
(working name `note_turn`) that records `{ move, focusNodeId, sessionComplete }`. This
keeps the interviewer prompt **pure voice** — no control structure leaks back into the
hot path — and concentrates all session-process signals (move, focus, memory,
end-of-session) in the Scribe, beside `note_memory`.

When `sessionComplete` is observed, the client stops soliciting further turns, flushes
the Scribe queue, and proceeds to artifacts.

### 3.6 Privacy: client-side-only data and opt-in persistence

Migrating the live path onto the server engine must not weaken Paar's local-first
guarantees:

- **State stays in the browser.** The server remains stateless per request — state in,
  `stateAfter` out, nothing retained between requests. No server database or session
  store is introduced.
- **Server-side persistence becomes opt-in, default OFF.** Today `/engine/turn`
  unconditionally writes `writeRun()` → `.paar-runs/` and `persistTick()` →
  `.paar-traces/`, persisting the full interview to server disk. That is correct for
  developer/eval tools but unacceptable for real user sessions. The `/engine/interview`
  and `/engine/scribe` handlers persist runs/traces **only** when explicitly enabled
  (a `PAAR_TRACE=1` env flag and/or a per-request `debug: true`). The workbench and synth
  harness enable it; the browser does not, so a normal user session writes nothing to
  server disk.
- **Keys stay server-side** (unchanged).

Stated for honesty (unchanged property): the model provider necessarily receives prompt
text to generate a reply. "Client-side only" means Paar keeps no copy, not that text
never transits the provider.

## 4. Provider-agnostic caching

### 4.1 One discipline, two mechanisms

All prompt caching — explicit (Anthropic `cache_control` markers) and automatic
(OpenAI-compatible prefix caching on GLM, DeepSeek, etc. via OpenCode Go) — requires a
**stable static prefix with dynamic content in the suffix**. That single restructuring
benefits every provider.

- `engine/prompt.js` splits into a **stable prefix** (persona, sobering moves, taxonomy,
  three-leg rule, voice rules) and a **dynamic tail** (turn count, checkpoint status,
  returning-vs-new note, interviewee name if it varies within a session). The tail moves
  to the end of the system content or into the first user message.

### 4.2 Normalized request shape

The normalized request expresses cache intent provider-neutrally:

- `system` may be a string (as today) **or** an array of blocks:
  `[{ text, cache: true }, { text }]`.
- An optional cache breakpoint on the last stable message (so a long transcript caches
  up to the newest exchange).

Provider translation:

| | `providers/anthropic.js` | `providers/opencode-go.js` |
|---|---|---|
| Cacheable blocks | emit `cache_control: { type: "ephemeral" }` at the boundary | concatenate to a stable prefix; automatic prefix caching applies; pass a cache hint where the endpoint accepts one |
| Model without cache support | n/a | no cache, full price, no degradation |

Caching is **best-effort per model**; pointing OpenCode at a cache-capable model just
works, with no provider hardcoded as "cannot cache."

### 4.3 Verifiable cache stats

Normalize per-provider cache usage into `usage.cachedInputTokens`
(Anthropic `cache_read_input_tokens` / `cache_creation_input_tokens`,
OpenAI `prompt_tokens_details.cached_tokens`, DeepSeek `prompt_cache_hit_tokens`) so the
`.tick.json` traces and the synth harness can confirm cache hit rates instead of
assuming them.

### 4.4 Principle: cache, never summarize

Transcript token growth is solved by caching the stable conversation prefix — **not** by
summarizing older turns. Summarization would destroy the verbatim recall the
Contradiction move depends on ("earlier you said X"). This is the "without degrading
performance" guarantee.

## 5. Error handling

- **Interview failure** → hot-path, user-facing error with provider status (unchanged
  from today's behavior).
- **Scribe failure** → the conversation has already advanced; the client logs it, that
  turn's graph update is simply absent, with an optional single retry. Graceful
  degradation is automatic — a direct benefit of going async (today's awkward mid-turn
  fallback logic is deleted).

## 6. What gets removed

- `engine/tick.js`: `mergeOps`, `synthesizeNodeId`, `slug` (merge-only helpers).
- `engine/prompt.js`: the json-ops `Output protocol` block.
- `engine/parse.js`: json-ops block extraction collapses to "spoken = full response
  text"; the `"missing json-ops block"` error path disappears.
- `server.js`: the `PAAR_SCRIBE_ENABLED` flag and its gate — the Scribe is now mandatory;
  the legacy `parseOps`-derived `opsToApply` and merge wiring.
- `js/` live-path duplication: `js/app.js#liveTurn`'s use of client-side
  `buildSystemPrompt`/`parseOps`, and the `js/taxonomy.js` / `js/moves.js` mirrors once
  unused. The demo-mode client path is **retained** (§3.0) — removal is scoped to the
  live-path engine reimplementation only.

## 7. Contract change

`/engine/turn` is replaced by `/engine/interview` + `/engine/scribe`. The browser's live
path **moves onto** these endpoints (§3.0) — it previously used `/v1/messages` directly.
`workbench.html` updates from `/engine/turn` to the split endpoints. The synth harness
updates likewise (subject role-play still via `/v1/messages`; interviewer via
`/engine/interview`; graph via `/engine/scribe`). `/v1/messages` remains available as a
raw proxy. `/health` reporting and the README update accordingly. This is a deliberate
revision of the Phase 2 "frozen browser contract"; both sides are owned.

## 8. Testing & acceptance

- **Unit:** prefix/tail split in `prompt.js`; per-provider cache translation
  (Anthropic markers, OpenCode passthrough/no-op); `usage.cachedInputTokens`
  normalization; the new `note_turn` Scribe tool (move/focus/sessionComplete).
- **Persistence gating:** `/engine/interview` and `/engine/scribe` write nothing to
  `.paar-runs/` / `.paar-traces/` by default; they persist only when `PAAR_TRACE=1` or
  `debug: true` is set. Cover both the off (default) and on cases.
- **Demo mode:** the client-side scripted demo path still applies ops and renders with no
  server present (regression guard for the §3.0 client-engine shrink).
- **Integration (acceptance vehicle = `npm run synth`):** run a Curie session and assert
  1. interviewer latency is decoupled from the Scribe (interview response returns before
     the Scribe completes),
  2. `cachedInputTokens` is ~0 on turn 1 and rises on subsequent turns,
  3. no duplicate nodes appear under rapid back-to-back turns (serialization works),
  4. the session ends cleanly on `sessionComplete` and the Scribe queue flushes.
- **Adversarial follow-up (optional, separate):** one run against a defensive/evasive
  profile to confirm move discipline still holds without a Coach — the deciding evidence
  for whether the Coach split is ever needed.

## 9. Sequencing (guidance for the plan)

1. **Caching** (prompt prefix/tail split + provider translation + usage normalization) —
   independent and shippable on its own; no behavior change to graph writing.
2. **Persistence gating** — make `writeRun`/`persistTick` opt-in (`PAAR_TRACE=1` /
   `debug: true`), default OFF. Small, and a prerequisite for safely routing the browser
   through the server engine (§3.6).
3. **Re-home focus/move/session-end into the Scribe** (`note_turn`) — must land *before*
   step 6 or the focus/move UI regresses.
4. **Endpoint split** — add `/engine/interview` + `/engine/scribe` (async server
   handlers), keeping `/engine/turn` temporarily so nothing breaks mid-migration.
5. **Migrate the live browser path + workbench + harness onto the split endpoints**;
   shrink the client engine to demo-only (§3.0). Remove `/engine/turn`.
6. **Remove json-ops / mergeOps / `PAAR_SCRIBE_ENABLED`** — the final cutover, safe once
   the Scribe owns everything the legacy path did.

## 10. Non-goals

- **Not the Coach split.** Move *selection* stays in the interviewer prompt for now;
  only move *recording* moves to the Scribe. The Coach is deferred pending adversarial
  evidence.
- **Not incremental Scribe upserts.** Patching a node instead of re-emitting it would
  cut output tokens but adds schema complexity; deferred to a follow-up.
- **Not a new state model.** State shape is unchanged except that graph-writing fields
  are populated by the Scribe rather than legacy ops.
- **Not transcript summarization.** Explicitly rejected (§4.4).
- **Not removing demo mode.** The client-side scripted demo path is retained for
  serverless/static hosting (§3.0); only the live-path client engine is removed.
- **Not adding server-side persistence of user data.** Persistence stays opt-in for
  dev/eval only (§3.6); no database or user-session store is introduced.

## 11. Open questions

1. **`note_turn` granularity.** One combined tool (`move` + `focusNodeId` +
   `sessionComplete`) vs. folding `sessionComplete` into `note_memory`. Leaning combined
   for a single clear session-process record. Decide at implementation.
2. **Scribe retry policy on failure.** Zero retries (simplest) vs. one retry before
   dropping the turn's ops. Leaning one retry; confirm against observed failure rates.
3. **OpenCode cache-hint wire detail.** Exactly which OpenCode-proxied models accept an
   explicit cache hint vs. cache purely automatically — verify per model during the
   caching task; the design degrades safely either way.
