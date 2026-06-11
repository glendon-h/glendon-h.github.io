# Paar — Phase 1: Clean Base — Design Spec

*Status: approved 2026-06-11 · First phase of the "make Paar great" roadmap (engine-first ladder).*

---

## 1. Context: the roadmap this belongs to

Goal for this arc of work: make the **whole product experience** great, optimized for
**real multi-session use starting with the author**, in this order:

| Phase | Scope | Status |
|---|---|---|
| **1. Clean base** | Reconcile in-flight work; make the branch self-contained and verified. | **This spec** |
| 2. Provider layer | `providers/` abstraction: Anthropic (native) + OpenCode Go behind one interface; per-agent model selection; keys env-only. | Future spec |
| 3. Multi-agent completion | Synthetic-profile eval harness → validate Scribe and retire legacy json-ops → Coach split → Portfolio agent. | Future spec |
| 4. Experience layer | Session resume, graph visualization (fuzzy-during / sharp-after), artifact presentation, first-run experience. | Future spec |

Each phase gets its own spec → plan → implementation cycle. Later phases are
re-brainstormed when reached; this table records intent, not commitments of detail.

## 2. Why Phase 1 exists

The branch `claude/build-app-spec-ZfMzQ` is not reproducible today:

- `server.js` requires `engine/prompt.js`, `engine/parse.js`, `engine/state.js`,
  `engine/taxonomy.js`, `engine/moves.js`, and `engine/run-log.js` — **none of which are
  committed**. A fresh clone of this branch cannot start the server.
- The frontend migration from browser-direct API calls to the local-server proxy
  (~1,200 changed lines across `js/api.js`, `js/app.js`, `js/storage.js`,
  `js/artifacts.js`, `js/paar.js`, `index.html`, `styles.css`, `.gitignore`) is sitting
  uncommitted in the working tree.
- The product docs (`paar_v1_spec.md`, the origin conversation, the synthetic-profile
  research template), the three synthetic profiles, `workbench.html`, and
  `package-lock.json` are all untracked.

Phases 2–4 change the engine and the app substantially. They need a verified,
committed baseline to diff against — especially Phase 3, whose Scribe-vs-legacy
divergence measurement assumes the legacy path is pinned.

## 3. Scope

### 3.1 Commit the working-tree diff as logical commits

1. `.gitignore`: ignore `.paar-traces/` and `.paar-runs/` (already in the diff).
2. Frontend local-server migration: `js/api.js`, `js/app.js`, `js/storage.js`,
   `js/artifacts.js`, `index.html`, `styles.css`. One commit; these lines are one
   coherent change (mode detection, SSE streaming, local-settings form, no key
   storage in the browser).
3. `js/paar.js` checkpoint-pacing change: separate commit (it alters interview
   behavior, not plumbing).

Before committing, audit each hunk: anything that looks half-finished or
contradicts the served behavior gets flagged rather than silently committed.

### 3.2 Track the missing files

- Engine modules: `engine/prompt.js`, `engine/parse.js`, `engine/state.js`,
  `engine/taxonomy.js`, `engine/moves.js`, `engine/run-log.js`.
- `workbench.html`, `package-lock.json`.
- Docs: `docs/paar_v1_spec.md`, `docs/paar_origin_conversation.txt`,
  `docs/synthetic_profile_research_template.md`.
- Profiles: `profiles/butler-octavia/`, `profiles/curie-marie/` (including its
  `runs/` sample), `profiles/fermor-patrick-leigh/`.

**Exclusion:** `docs/Glendon_Hass_CV_May_2026.docx` is a personal document that
landed in the repo incidentally. It stays untracked and gets a `.gitignore` entry
(`docs/*.docx`) so it cannot be committed by accident.

### 3.3 Verify

- `node --test tests/` passes.
- `npm start` boots; `GET /health` and `GET /__paar_health` respond.
- `index.html` loads in demo mode without the server and in local mode with it.
- `workbench.html` loads and can display run history.
- Any failure found here is fixed within this phase (it is by definition part of
  "the base works").

### 3.4 Truth-up the README

README claims match repo reality after the commits: file layout, endpoints,
flags (`PAAR_SCRIBE_ENABLED`, `PAAR_LOG_REASONING`, etc.), and how to run the
tests. Add a short "project layout" section so a newcomer can orient.

## 4. Non-goals

- No code redesign, no refactors, no new features. Behavior at the end of Phase 1
  is identical to behavior at the start; only the repo's honesty changes.
- No provider work (Phase 2), no agent work (Phase 3), no UI work (Phase 4).
- No restructuring of `.paar-runs/` / `.paar-traces/` formats.

## 5. Acceptance criteria

1. `git status` is clean (only the ignored CV and trace/run dirs untracked).
2. A fresh clone of the branch can `npm install && npm start` and serve the app.
3. `node --test tests/` passes on the fresh clone.
4. README describes the repo as it actually is.
