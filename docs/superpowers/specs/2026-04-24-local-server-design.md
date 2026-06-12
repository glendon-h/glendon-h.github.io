# Local Server Design — Paar

**Date:** 2026-04-24  
**Status:** Approved  
**Scope:** Add a Node.js local server so the app runs without an API key in the browser, while keeping the existing direct-API and demo modes fully intact.

---

## Problem

The app currently requires the user to paste an Anthropic API key into browser localStorage. Users who already have Claude access (e.g. via Claude Code / Max subscription) have no way to leverage that access — they must manage a separate key in the UI.

---

## Goal

- Run `node server.js` and open `localhost:3000` — no API key in the browser.
- Users who prefer the direct-API path (e.g. on GitHub Pages) are unaffected.
- Demo mode (no key, no server) continues to work for public visitors.

---

## Runtime Modes

The app supports three modes, auto-detected on page load:

| Mode | Badge | Trigger | API path |
|------|-------|---------|----------|
| **Local** | `LOCAL` (green) | `GET /health` returns `{"local":true}` | `POST /v1/messages` (same origin) |
| **API Key** | `API KEY` (blue) | `/health` unreachable, key present in localStorage | Direct to `api.anthropic.com` |
| **Demo** | `DEMO` (gray) | `/health` unreachable, no key | Hardcoded `DEMO_SCRIPT` |

Mode detection runs once at startup via `detectMode()` in `api.js` and stores the result in `window.__paarMode`. No polling.

---

## Architecture

```
localhost:3000
      │
      ├── GET  /           → serves index.html
      ├── GET  /styles.css → serves styles.css
      ├── GET  /js/*       → serves js/ directory
      ├── GET  /health     → {"local": true}
      └── POST /v1/messages → proxies to Anthropic SDK
                               reads ANTHROPIC_API_KEY from process.env
                               returns response body unchanged
```

The server is a plain Node.js `http` module — no Express, no extra dependencies beyond `@anthropic-ai/sdk`.

---

## Files

### Created

#### `server.js`

Responsibilities:
- Serve static files from the repo root (`index.html`, `styles.css`, `js/*`).
- `GET /health`: return `{"local":true}` with `Content-Type: application/json`.
- `POST /v1/messages`: read the request body, call `anthropic.messages.create()` with the parsed payload, return the response JSON. If `ANTHROPIC_API_KEY` is not set, respond `503` with `{"error":"ANTHROPIC_API_KEY not set"}`.
- All other paths: 404.
- Log the port on startup.

No streaming in v1 — matches the current non-streaming behaviour of `callClaude()`.

#### `package.json`

```json
{
  "name": "paar",
  "version": "1.0.0",
  "scripts": {
    "start": "node server.js"
  },
  "dependencies": {
    "@anthropic-ai/sdk": "^0.51.0"
  }
}
```

#### `.gitignore` addition

Append `node_modules/` if not already present.

---

### Modified

#### `js/api.js`

Add at module initialisation:

```js
async function detectMode() {
  try {
    const res = await fetch('/health', { method: 'GET' });
    if (res.ok) {
      const data = await res.json();
      if (data.local) { window.__paarMode = 'local'; return; }
    }
  } catch (_) {}
  const state = loadState();
  window.__paarMode = state.api?.key ? 'apikey' : 'demo';
}
```

`detectMode()` is called once inside a `DOMContentLoaded` listener.

`callClaude(messages, systemPrompt, model)` changes:
- If `window.__paarMode === 'local'`: POST to `/v1/messages` with the same body shape already used for `api.anthropic.com`. No `x-api-key` header needed. No `anthropic-dangerous-direct-browser-access` header needed.
- Otherwise: existing code path unchanged.

No other changes to `api.js`.

#### `index.html`

Settings view additions:

1. **Mode badge** — a `<span id="paar-mode-badge">` element rendered near the top of the settings panel. Populated by `app.js` after `detectMode()` resolves:
   - Local: green pill, text `LOCAL`
   - API Key: blue pill, text `API KEY`
   - Demo: gray pill, text `DEMO`

2. **API key field visibility** — wrap the existing API key `<div>` in a container that `app.js` hides (`display: none`) when `window.__paarMode === 'local'`. Show a one-line note instead: `"Running locally — no API key needed."`.

No changes to the API key storage logic; the field is merely hidden, not removed.

---

## Data Flow (Local Mode)

```
User types answer
      ↓
app.js → callClaude(messages, system, model)
      ↓ (window.__paarMode === 'local')
POST http://localhost:3000/v1/messages
  body: { model, system, messages, max_tokens }
      ↓
server.js → anthropic.messages.create(body)
      ↓
Anthropic API → response JSON
      ↓
server.js → res.end(JSON.stringify(response))
      ↓
api.js → existing parseOps / applyOps path (unchanged)
      ↓
Graph + transcript update as normal
```

---

## Error Handling

| Scenario | Behaviour |
|----------|-----------|
| `ANTHROPIC_API_KEY` not set in env | Server returns `503`; browser falls back to API Key mode with an alert: "Local server is running but has no API key configured." |
| Server not running when user opens page | `/health` fetch fails → mode set to `apikey` or `demo` as before |
| Server crashes mid-session | Next `callClaude` call fails; existing error handling in `api.js` surfaces the error to the user unchanged |

---

## Setup Instructions

```bash
# 1. Clone and install
git clone https://github.com/glendon-h/glendon-h.github.io.git
cd glendon-h.github.io
npm install

# 2. Set your API key (same one Claude Code uses — do this once in your shell profile)
export ANTHROPIC_API_KEY=sk-ant-...

# 3. Start
node server.js
# → Paar running at http://localhost:3000

# Open http://localhost:3000 — Settings will show LOCAL badge, no key field.
```

---

## Out of Scope

- Streaming responses
- Multi-session or multi-user support
- Authentication / access control on the local server
- Changes to the D3 graph, transcript format, localStorage schema, or narrative generation
- Demo script content or length
- GitHub Pages deployment behaviour
