# Paar

Paar is a Socratic interview app that maps a person as a bundle of abilities,
skills, knowledge, work styles, interests, and contexts where they thrive.

The app is local-server first:

- Local mode: run the included Node server and keep provider keys out of browser storage.
- Demo mode: if no local server is detected, Paar uses the scripted demo.

## Project layout

- `index.html`, `js/`, `styles.css` — the browser app (interview UI, graph, artifacts)
- `server.js` — local Node server: provider proxy, engine endpoints, static files
- `engine/` — the Paar engine: prompt building, op parsing/apply, taxonomy, moves, Scribe, tick orchestration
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

OpenCode Go:

```bash
set OPENCODE_GO_API_KEY=...
set OPENCODE_GO_MIN_MAX_TOKENS=5000
set PAAR_PROVIDER_TIMEOUT_MS=60000
set PAAR_STREAM_REASONING=1
set PAAR_LOG_REASONING=1
npm start
```

Then open `http://localhost:3000`.

For engine development, open `http://localhost:3000/workbench.html`. The
workbench calls the Paar Engine directly and shows the prompt request, parsed
operations, applied state, reasoning text, raw provider response, and run
history.

On macOS/Linux, use `export` instead of `set`.

The Settings page stores local startup preferences and can copy a PowerShell
startup command. It does not store provider API keys. Paste the key into the
terminal command before launching the server.

OpenCode Go is currently the only provider; the server is configured by
`OPENCODE_GO_API_KEY` alone. The model saved in Settings is sent with each
request. Set `OPENCODE_GO_MODEL` only when you want the server environment to
override the browser preference.

Provider calls time out after 60 seconds by default. Override with
`PAAR_PROVIDER_TIMEOUT_MS`.

Some reasoning models may spend the whole completion budget on hidden
`reasoning_content` and return no final visible text. The OpenCode Go path
therefore uses at least 3000 output tokens by default. Override with
`OPENCODE_GO_MIN_MAX_TOKENS`.

OpenCode Go local mode streams visible output to the browser. Paar still waits
for the completed turn before applying graph updates, because the `json-ops`
block is parsed from the final response.

For development, streamed reasoning traces are captured in the browser:

```js
window.__paarLastReasoningTrace
window.__paarReasoningTraces
```

Server-side trace logging writes JSON files to `.paar-traces/` when either
`PAAR_STREAM_REASONING=1` or `PAAR_LOG_REASONING=1` is set. The trace directory
is gitignored. Set `PAAR_PROVIDER_DEBUG=1` to also warn on the server console
when the provider returns no visible content.

Engine workbench runs are saved as JSON in `.paar-runs/`. This directory is
also gitignored because it can contain raw provider responses and user test
data.

The local server exposes:

- `GET /health`
- `GET /__paar_health`
- `POST /v1/messages`
- `POST /v1/messages?stream=1`
- `POST /engine/turn`
- `GET /engine/runs`
- `GET /engine/runs/:id`
- static files from this repository

## Scribe (experimental)

Paar can run a second model call after each turn — the Scribe — which emits
structured tool calls (`upsert_node`, `add_edge`, `log_hypothesis`,
`propose_experiment`, `note_memory`) into the graph instead of relying on the
single-agent JSON-ops block. The Scribe is the first step of the multi-agent
migration described in `docs/superpowers/specs/2026-05-14-paar-multi-agent-design.md`.

Enable with:

```bash
PAAR_SCRIBE_ENABLED=1 npm start
```

When enabled, each turn writes a `*.tick.json` file to `.paar-traces/`
containing the legacy ops, the Scribe ops, the merge result (with divergence
log), and the final applied/rejected ops. Use these to evaluate whether the
Scribe is reliable enough to retire the legacy json-ops path.
