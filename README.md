# Paar

Paar is a Socratic interview app that maps a person as a bundle of abilities,
skills, knowledge, work styles, interests, and contexts where they thrive.

The app is local-server first:

- Local mode: run the included Node server and keep provider keys out of browser storage.
  The live browser runs on the server engine (the `interview` and `scribe` endpoints);
  with no server detected, Paar runs a scripted client-side demo.
- Demo mode: if no local server is detected, Paar uses the scripted demo.

## Project layout

- `index.html`, `js/`, `styles.css` — the browser app (interview UI, graph, artifacts)
- `server.js` — local Node server: provider proxy, engine endpoints, static files
- `providers/` — model providers (Anthropic via official SDK, OpenCode Go) behind one interface
- `engine/` — the Paar engine: prompt building, op apply, taxonomy, moves, Scribe, tick orchestration
- `workbench.html` — engine development workbench (`/workbench.html`)
- `tests/engine/` — engine test suite (`npm test`)
- `profiles/` — synthetic interview subjects for evaluation runs
- `docs/` — product spec, origin conversation, design specs and plans (`docs/superpowers/`)

## Tests

```bash
npm test
```

Runs the engine suite with Node's built-in test runner (Node 18+).

## Local Mode

Install once:

```bash
npm install
```

Anthropic (default provider):

```powershell
$env:ANTHROPIC_API_KEY = "..."
npm start
```

OpenCode Go:

```powershell
$env:PAAR_PROVIDER = "opencode-go"
$env:OPENCODE_GO_API_KEY = "..."
npm start
```

`PAAR_PROVIDER` (`anthropic` | `opencode-go`) picks the provider explicitly.
If unset, the server infers it from which API key is present
(`ANTHROPIC_API_KEY` wins). With neither key, the app runs in demo mode.

Model selection, most specific wins:

1. `OPENCODE_GO_MODEL` (OpenCode Go only — locks the model)
2. The model saved in Settings (sent with each request)
3. `PAAR_INTERVIEWER_MODEL` / `PAAR_SCRIBE_MODEL` (per agent role)
4. `PAAR_MODEL`
5. Provider default (`claude-opus-4-8` for Anthropic, `glm-5.1` for OpenCode Go)

Then open `http://localhost:3000`.

For engine development, open `http://localhost:3000/workbench.html`. The
workbench calls the Paar Engine directly and shows the prompt request, parsed
operations, applied state, reasoning text, raw provider response, and run
history.

On macOS/Linux, use `export NAME=value` instead of `$env:NAME = "value"`.

The Settings page stores local startup preferences and can copy a PowerShell
startup command. It does not store provider API keys. Paste the key into the
terminal command before launching the server.

The model saved in Settings is sent with each request (see the resolution
order above). For OpenCode Go, set `OPENCODE_GO_MODEL` when you want the server
environment to lock the model and override the browser preference.

Provider calls time out after 60 seconds by default. Override with
`PAAR_PROVIDER_TIMEOUT_MS`.

Some OpenCode Go reasoning models may spend the whole completion budget on
hidden `reasoning_content` and return no final visible text. The OpenCode Go
path therefore uses at least 3000 output tokens by default. Override with
`OPENCODE_GO_MIN_MAX_TOKENS`.

Both providers stream visible output to the browser. The interviewer reply
streams and renders immediately; the graph is updated a beat later by the
Scribe — the `/engine/scribe` call that runs after each interviewer turn —
rather than by parsing the reply. With `PAAR_STREAM_REASONING=1`, reasoning is
streamed to the UI as it arrives — OpenCode Go `reasoning_content` deltas, and
Anthropic summarized adaptive-thinking deltas.

For development, streamed reasoning traces are captured in the browser:

```js
window.__paarLastReasoningTrace
window.__paarReasoningTraces
```

Server-side trace logging captures reasoning content to `.paar-traces/` when
`PAAR_STREAM_REASONING=1` or `PAAR_LOG_REASONING=1` is set — these flags control
whether reasoning *content* is captured, not whether run/tick files are written.
The trace directory is gitignored. Set `PAAR_PROVIDER_DEBUG=1` to also warn on
the server console when the provider returns no visible content.

Prompt caching is automatic. The interviewer and Scribe send a stable, cacheable
prompt prefix; on Anthropic this uses `cache_control`, and on OpenCode-proxied models
that support it (e.g. GLM, DeepSeek) the stable prefix caches automatically. Cache hit
counts are recorded as `usage.cachedInputTokens` in run/trace logs.

Server-side run and trace logging is **off by default** — a normal session writes
nothing to server disk. Enable it for development with `PAAR_TRACE=1`, or per request by
sending `"debug": true` in the `/engine/interview` or `/engine/scribe` body.
Traces are written to `.paar-runs/` and `.paar-traces/` (both gitignored).

Engine workbench runs are saved as JSON in `.paar-runs/`. This directory is
also gitignored because it can contain raw provider responses and user test
data.

The local server exposes:

- `GET /health`
- `GET /__paar_health`
- `POST /v1/messages`
- `POST /v1/messages?stream=1`
- `POST /engine/interview`
- `POST /engine/scribe`
- `GET /engine/runs`
- `GET /engine/runs/:id`
- static files from this repository

## Scribe

The Scribe is the sole graph writer. After each interviewer turn, the browser
(and the workbench and synth harness) calls `/engine/scribe`, which runs a
second model call that emits structured tool calls — `upsert_node`, `add_edge`,
`log_hypothesis`, `propose_experiment`, `note_memory`, and `note_turn` (which
records the sobering move, current focus, and session-complete) — and applies
them to the graph. The interviewer prompt is pure conversational voice; it no
longer emits a json-ops block.

The Scribe runs asynchronously: the interviewer reply renders immediately and
the graph fills in a beat later when the Scribe lands.

When persistence is enabled (`PAAR_TRACE=1` or `"debug": true`), each Scribe
call writes a `*.tick.json` to `.paar-traces/` containing the Scribe ops and
the applied/rejected ops.
