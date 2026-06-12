# Paar — Phase 2: Provider Layer — Design Spec

*Status: approved 2026-06-11 · Second phase of the "make Paar great" roadmap
(engine-first ladder). Builds on the Phase 1 clean base
(`2026-06-11-paar-phase1-clean-base-design.md`).*

---

## 1. Goal

Replace the hardcoded OpenCode Go plumbing in `server.js` with a `providers/`
abstraction that supports **Anthropic (primary, via the official SDK)** and
**OpenCode Go (retained, behavior-identical)** behind one interface, with
**per-agent-role model selection** so Phase 3's Coach can run on a cheap model
while the Interviewer runs on a strong one. The browser-facing contract is
frozen — no endpoint, SSE-event, or health-shape changes beyond a new
`provider` value.

Decisions locked during brainstorming:
- **Official `@anthropic-ai/sdk`** — the repo's first npm dependency.
- **Default model `claude-opus-4-8`** for the interview path.

## 2. Current state (what this replaces)

`server.js` hardcodes OpenCode Go in three places: `callOpenCodeGo`
(non-stream chat), `callProviderForEngine` (engine turns + Scribe tools),
and `streamOpenCodeGo` (SSE). `engine/scribe.js` parses OpenAI-style
`tool_calls` (`function.arguments` JSON strings). Engine turns always send
`temperature: 0.55`, which recent Claude models reject (sampling params
removed on Opus 4.7+). `PAAR_PROVIDER` does not exist (Phase 1 removed the
fictional README references).

## 3. Design

### 3.1 `providers/` module

```
providers/
  index.js        — registry, selection, model resolution
  anthropic.js    — official SDK
  opencode-go.js  — extracted from server.js, behavior-identical
```

**Provider contract** (each module exports a factory returning):

```js
{
  id: "anthropic" | "opencode-go",
  envKey: "ANTHROPIC_API_KEY" | "OPENCODE_GO_API_KEY",
  configured: boolean,
  defaultModel: string,
  modelLocked: boolean,            // opencode-go OPENCODE_GO_MODEL semantics
  supportsStreaming: boolean,
  complete(request) -> Promise<NormalizedResult>,
  stream(request, sink) -> Promise<void>,
}
```

**NormalizedRequest** (input to both methods):

```js
{
  model:       string,
  system:      string,
  messages:    [{ role: "user"|"assistant", content: string }],
  maxTokens:   number,
  temperature: number | undefined,   // providers MAY drop it (see 3.3)
  tools:       [{ name, description, parameters }] | undefined,  // JSON Schema, engine/schemas.js shape
  toolChoice:  "auto" | "required" | undefined,
}
```

**NormalizedResult** (from `complete`):

```js
{
  text:          string,
  reasoningText: string,
  toolCalls:     [{ name: string, args: object }],   // args already parsed
  usage:         { inputTokens, outputTokens } | null,
  model:         string,      // what actually served the request
  raw:           object,      // provider response for run logs (redacted upstream as today)
  latencyMs:     number,
}
```

**Stream sink** (callbacks invoked by `stream`): `onDelta(text)`,
`onReasoning(text)`, `onDone({ text, model })`, `onError({ message, status })`.
`server.js` owns the SSE encoding; providers never touch `res`.

### 3.2 Provider selection

`resolveProvider()` in `providers/index.js`:

1. `PAAR_PROVIDER=anthropic|opencode-go` if set (now a real env var; README
   documents it as such).
2. Else infer: `ANTHROPIC_API_KEY` present → anthropic; else
   `OPENCODE_GO_API_KEY` present → opencode-go.
3. Else: anthropic, unconfigured (`configured: false`) — health reports it,
   browser falls back to demo mode exactly as today.

### 3.3 Anthropic provider

- `@anthropic-ai/sdk`; key from `ANTHROPIC_API_KEY` env only (same posture:
  keys never in browser storage or request bodies).
- `defaultModel: "claude-opus-4-8"`.
- **Sampling params are never sent** — `temperature` from the engine is
  dropped (removed on Opus 4.7+/Fable; behavior steered by prompt).
- **Non-stream (`complete`)**: `client.messages.create` with `system`,
  `messages`, `max_tokens`. Tools translate to Anthropic shape
  (`{ name, description, input_schema }`); `toolChoice: "required"` →
  `tool_choice: { type: "any" }`. Response `tool_use` blocks normalize to
  `{ name, args: block.input }`; `text` blocks concatenate to `text`;
  `thinking` blocks (summarized) concatenate to `reasoningText`.
- **Stream**: `client.messages.stream` with
  `thinking: { type: "adaptive", display: "summarized" }`. `text_delta` →
  `onDelta`; `thinking_delta` → `onReasoning` (server gates emission on
  `PAAR_STREAM_REASONING`, as today); `finalMessage()` → `onDone`.
- **Errors**: SDK typed errors map to `{ message, status }` using the error's
  `status`; `stop_reason: "refusal"` surfaces as an error with a clear
  message. SDK default retries (429/5xx) are kept.
- **Timeout**: SDK `timeout` option set from `PAAR_PROVIDER_TIMEOUT_MS`
  (default 60000, as today).

### 3.4 OpenCode Go provider

Code moves from `server.js` verbatim where possible. Behavior identical:
endpoint, `OPENCODE_GO_MIN_MAX_TOKENS` floor, `OPENCODE_GO_MODEL` lock,
empty-response diagnostics, reasoning_content extraction. One change: its
OpenAI-style `tool_calls` are parsed to normalized `{ name, args }` inside
the provider (JSON.parse of `function.arguments`), so `engine/scribe.js`
stops knowing about wire formats.

### 3.5 Per-agent model resolution

Calls are tagged with a role: `interviewer` (main turn + `/v1/messages`) or
`scribe` (Scribe call); `coach`/`portfolio` reserved for Phase 3.

`resolveModel({ role, requestedModel, provider })`:

1. If `provider.modelLocked` → provider's locked model (opencode-go
   backcompat).
2. `requestedModel` (browser Settings / request body).
3. `PAAR_<ROLE>_MODEL` env (e.g. `PAAR_SCRIBE_MODEL`).
4. `PAAR_MODEL` env.
5. `provider.defaultModel`.

### 3.6 server.js and engine changes

- `handleMessages` / `handleEngineTurn` call `resolveProvider()` +
  `provider.complete/stream`; all `callOpenCodeGo` / `callProviderForEngine` /
  `streamOpenCodeGo` / `extractOpenAI*` / `normalizeOpenAI*` functions are
  deleted from `server.js` (they live in `providers/opencode-go.js`).
- `/health` unchanged in shape; `provider` now reports the resolved id,
  `streaming` reports `provider.supportsStreaming` (true for both).
- `engine/scribe.js`: `toolCallsToOps` consumes normalized
  `{ name, args }` (no JSON.parse, no `function` wrapper). Its tests update
  accordingly. Tick/run-log shapes unchanged (raw tool calls recorded as the
  normalized form).

### 3.7 Frontend (minimal)

- Settings provider field becomes a select: `anthropic` (default) /
  `opencode-go`.
- `buildLocalCommand()` emits `$env:ANTHROPIC_API_KEY="..."` or
  `$env:OPENCODE_GO_API_KEY="..."` per selection, plus
  `$env:PAAR_PROVIDER` when the user picked one explicitly.
- No other UI changes. SSE handling untouched (event contract frozen).

### 3.8 Testing

Providers accept an injected client/fetch (constructor arg, defaulting to the
real one) so tests run without network:

- Request translation per provider: tool shape mapping, temperature
  stripping (anthropic), min-max-tokens floor (opencode-go), model lock.
- `resolveProvider` / `resolveModel` matrices.
- Tool-call normalization both directions (Anthropic `tool_use` blocks,
  OpenAI `tool_calls`).
- Stream mapping: fake Anthropic stream events → sink calls.
- Existing engine tests keep passing (scribe tests updated to normalized
  shape).

End-to-end (manual, with real `ANTHROPIC_API_KEY`): boot, `/health` shows
`anthropic` + configured, run interview turns in the app (streaming + reasoning
trace), run workbench turns with `PAAR_SCRIBE_ENABLED=1`, confirm ops apply,
ticks persist, divergence log populated.

## 4. Non-goals

- No Coach or Portfolio agents (Phase 3) — only the resolution hook for them.
- No prompt changes, no UI redesign, no graph work (Phase 4).
- No streaming for `/engine/turn` (stays request/response).
- No browser-direct Anthropic calls; keys stay in the terminal env.
- No change to run/tick/trace file formats beyond tool calls being stored in
  normalized form.

## 5. Acceptance criteria

1. With only `ANTHROPIC_API_KEY` set: `/health` reports
   `provider: "anthropic", configured: true`; a real interview turn streams
   text (and reasoning when `PAAR_STREAM_REASONING=1`); `/engine/turn`
   applies ops; Scribe path works with `PAAR_SCRIBE_ENABLED=1`.
2. With only `OPENCODE_GO_API_KEY` set: behavior is identical to Phase 1
   (regression-checked via existing tests + a manual turn if a key is
   available).
3. With neither key: demo mode, exactly as today.
4. `npm test` passes; new provider tests cover the matrices in 3.8.
5. `server.js` contains no provider-specific wire-format code.
6. README documents `PAAR_PROVIDER`, `ANTHROPIC_API_KEY`, `PAAR_MODEL`,
   `PAAR_<ROLE>_MODEL`, and the new default model.
