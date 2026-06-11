# Paar Phase 1: Clean Base Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make branch `claude/build-app-spec-ZfMzQ` self-contained, committed, and verified — a fresh clone can install, test, and run — with zero behavior change.

**Architecture:** No code design work. The plan turns the dirty working tree into logical commits, tracks the untracked files the server depends on, verifies everything end to end (including from a fresh clone), and updates the README to match reality.

**Tech Stack:** git, Node 18+ (`node --test`), the existing static-file Node server (`server.js`).

**Spec:** `docs/superpowers/specs/2026-06-11-paar-phase1-clean-base-design.md`

**Pre-verified facts (2026-06-11):** `npm test` passes 34/34 on the dirty tree. The `js/paar.js` diff is the checkpoint-pacing prompt change plus one comment fix. The `.gitignore` diff adds `.paar-traces/` and `.paar-runs/`.

---

### Task 1: Commit `.gitignore` (traces, runs, and the CV exclusion)

**Files:**
- Modify: `.gitignore`

- [ ] **Step 1: Add the docx exclusion to the already-modified `.gitignore`**

Final file content must be exactly:

```gitignore
node_modules/
.superpowers/
.paar-traces/
.paar-runs/
docs/*.docx
```

- [ ] **Step 2: Verify the CV is now ignored**

Run: `git status --short docs/`
Expected: `docs/Glendon_Hass_CV_May_2026.docx` no longer appears as `??`. The three `.md`/`.txt` docs still appear as untracked.

- [ ] **Step 3: Commit**

```bash
git add .gitignore
git commit -m "gitignore: exclude trace/run output dirs and personal docx files"
```

---

### Task 2: Commit the frontend local-server migration

**Files:**
- Modify (already changed in working tree, commit as-is after review): `js/api.js`, `js/app.js`, `js/storage.js`, `js/artifacts.js`, `index.html`, `styles.css`

- [ ] **Step 1: Review the diff hunk-by-hunk**

Run: `git diff js/api.js js/app.js js/storage.js js/artifacts.js index.html styles.css`

Confirm the change is one coherent migration and nothing else:
- `js/api.js`: local-server mode detection (`detectMode()` hitting `/__paar_health` / `/health`), SSE streaming reader, no API-key handling.
- `js/storage.js`: settings schema `api: { key, model }` → `local: { provider, model, streamReasoning, logReasoning, minOutputTokens, timeoutMs }`; no key persisted.
- `js/app.js`: streaming UI (draft bubble, reasoning trace capture), local-settings form, PowerShell startup-command builder, mode-aware errors.
- `js/artifacts.js`: gate on `window.__paarMode !== "local"` instead of key presence.
- `index.html`: settings form swap (key field → local config), mode badge, copy-command button.
- `styles.css`: `.reasoning-stream`, `.mode-badge`, `.command-out`, `.field-label` styles.

If any hunk does something outside this list, STOP and report it instead of committing.

- [ ] **Step 2: Commit**

```bash
git add js/api.js js/app.js js/storage.js js/artifacts.js index.html styles.css
git commit -m "Migrate frontend to local-server mode with streamed output

Replace browser-stored API keys with a local Node server proxy.
Mode detection picks local vs scripted demo; local mode streams
text and reasoning deltas over SSE. Settings store launch prefs
only — keys never leave the terminal environment."
```

---

### Task 3: Commit the interview checkpoint-pacing change

**Files:**
- Modify (already changed in working tree): `js/paar.js`

- [ ] **Step 1: Commit (diff already audited — see pre-verified facts)**

```bash
git add js/paar.js
git commit -m "paar.js: add session-pacing checkpoint rules to system prompt

At 10+ user turns (or 2-3 trunks probed with real evidence) Paar
must offer a synthesis-and-stop checkpoint before opening a new
deep probe, and must respond to stop/wrap/fatigue signals instead
of only noticing them."
```

- [ ] **Step 2: Verify the working tree has no modified tracked files left**

Run: `git status --short`
Expected: only `??` (untracked) entries remain — no ` M ` lines.

---

### Task 4: Track the engine modules the server requires

**Files:**
- Add (existing, untracked): `engine/prompt.js`, `engine/parse.js`, `engine/state.js`, `engine/taxonomy.js`, `engine/moves.js`, `engine/run-log.js`, `workbench.html`, `package-lock.json`

- [ ] **Step 1: Confirm these are exactly the engine files still untracked**

Run: `git status --short engine/ workbench.html package-lock.json`
Expected: exactly the eight files above listed as `??`, nothing else.

- [ ] **Step 2: Run the tests (they import these modules)**

Run: `npm test`
Expected: `pass 34`, `fail 0`.

- [ ] **Step 3: Commit**

```bash
git add engine/prompt.js engine/parse.js engine/state.js engine/taxonomy.js engine/moves.js engine/run-log.js workbench.html package-lock.json
git commit -m "Track engine modules, workbench, and lockfile

server.js requires engine/prompt, parse, state, taxonomy, moves,
and run-log, but none were committed — a fresh clone could not
boot. Adds the engine workbench page and the npm lockfile so
installs are reproducible."
```

---

### Task 5: Track docs and synthetic profiles

**Files:**
- Add (existing, untracked): `docs/paar_v1_spec.md`, `docs/paar_origin_conversation.txt`, `docs/synthetic_profile_research_template.md`, `profiles/` (three profile dirs incl. `profiles/curie-marie/runs/`)

- [ ] **Step 1: Confirm the CV is not picked up by the add**

Run: `git add --dry-run docs/ profiles/`
Expected: lists the three docs files and the profiles files; `Glendon_Hass_CV_May_2026.docx` absent.

- [ ] **Step 2: Commit**

```bash
git add docs/paar_v1_spec.md docs/paar_origin_conversation.txt docs/synthetic_profile_research_template.md profiles/
git commit -m "Track product docs and synthetic interview profiles

Adds the V1 product spec, the origin conversation transcript, the
synthetic-profile research template, and three researched profiles
(Octavia Butler, Marie Curie, Patrick Leigh Fermor) with one sample
run. These seed the Phase 3 eval harness."
```

- [ ] **Step 3: Verify git status is clean**

Run: `git status --short`
Expected: empty output.

---

### Task 6: End-to-end verification, including fresh clone

**Files:** none (verification only)

- [ ] **Step 1: Full test suite on the working tree**

Run: `npm test`
Expected: `pass 34`, `fail 0`.

- [ ] **Step 2: Boot the server and hit the health endpoints**

Run (background): `npm start`
Then: `curl -s http://localhost:3000/health` and `curl -s http://localhost:3000/__paar_health`
Expected: HTTP 200 with a JSON body reporting provider status (provider may be `null`/demo — no key is set; that's fine).

- [ ] **Step 3: Confirm both pages are served**

Run: `curl -s -o NUL -w "%{http_code}" http://localhost:3000/` and `curl -s -o NUL -w "%{http_code}" http://localhost:3000/workbench.html`
Expected: `200` for both. Stop the server afterward.

- [ ] **Step 4: Fresh-clone proof**

```bash
git clone --branch claude/build-app-spec-ZfMzQ . "$TEMP/paar-fresh-clone"
cd "$TEMP/paar-fresh-clone"
npm install
npm test
```

Expected: clone succeeds, install succeeds, tests `pass 34`, `fail 0`. Then boot `npm start` in the clone and confirm `curl -s -o NUL -w "%{http_code}" http://localhost:3000/` returns `200` (stop the server and delete `$TEMP/paar-fresh-clone` afterward).

If any step fails, fix the cause in the main repo (the likely cause is a still-untracked file), commit the fix, and rerun this task from Step 4.

---

### Task 7: Truth-up the README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Add a "Project layout" section and a "Tests" section**

Insert after the intro paragraph (before "## Local Mode"):

````markdown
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
````

- [ ] **Step 2: Read the rest of README.md and correct any claim that no longer matches the repo**

Check specifically: the endpoint list against `server.js`, the env-var names against `server.js`, and the Scribe section against `engine/scribe.js` + `engine/tick.js`. Fix mismatches; leave accurate text alone.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "README: add project layout and test instructions, true-up claims"
```

---

### Task 8: Acceptance check against the spec

**Files:** none

- [ ] **Step 1: Walk the spec's acceptance criteria**

1. `git status --short` → empty.
2. Fresh clone installs, tests, and serves (done in Task 6 — confirm it was rerun if any later commit changed files).
3. `npm test` → `pass 34, fail 0`.
4. README matches reality (Task 7).

Expected: all four hold. Report the result with the final `git log --oneline` of the new commits.
