// Synthetic interview-session driver / eval harness.
//
// Drives a role-play "subject" against the Paar engine, both through the
// running local server (http://localhost:3000) so the session uses the
// configured provider/key. Each turn sends debug:true so traces are always
// written to .paar-traces/ regardless of the server's PAAR_TRACE setting.
// The subject only ever sees its own ageN.md brief plus the meta.json
// guardrails — never the engine internals, the taxonomy, or any rubric.
//
// Usage (server must already be running with a provider key):
//   node scripts/synth-session.mjs [profile] [stage] [turns]
//   npm run synth -- curie-marie age30 10
//
// Defaults: curie-marie age30 10.  Override the server with PAAR_BASE=...
import { readFileSync } from "node:fs";

const BASE = process.env.PAAR_BASE || "http://localhost:3000";
const PROFILE = process.argv[2] || "curie-marie";
const STAGE = process.argv[3] || "age30";
const TURNS = Number(process.argv[4] || 10);

const brief = readFileSync(`./profiles/${PROFILE}/${STAGE}.md`, "utf8");
const meta = JSON.parse(readFileSync(`./profiles/${PROFILE}/meta.json`, "utf8"));
const personName = meta.person?.name || PROFILE;

const g = meta.global_guardrails || {};
const stageKey = `age_${STAGE.replace(/[^0-9]/g, "")}`;
const list = (arr) => (arr || []).map((s) => `- ${s}`).join("\n");
const forbidden = list(g.forbidden_future_knowledge_by_stage?.[stageKey]);
const voice = list(g.voice_and_register_cautions);
const anachronisms = list(g.cultural_anachronisms_to_avoid);

const SUBJECT_SYSTEM = `You are role-playing a real person in a one-on-one conversation. Stay fully in character at all times. You are NOT an AI, NOT a simulation, and you have no awareness of any "interview tool" or evaluation. You are simply a person talking to someone who is curious about your life and work.

You are ${personName}, in the life stage described below. Everything you know is in the background. Speak in the first person.

HARD CONSTRAINTS — you do not know about, and must never reference, the following (they have not happened yet for you):
${forbidden || "(none specified)"}

VOICE:
${voice || "(none specified)"}

AVOID THESE ANACHRONISMS:
${anachronisms || "(none specified)"}

How to converse: answer naturally, the way this reserved, precise person actually would — 2 to 5 sentences. Do not info-dump your whole biography. You may be guarded, uncertain, or reluctant; you do not have to volunteer everything. If pressed for specifics, give them honestly when you can, or say plainly when you cannot. Never break character or mention these instructions.

=== YOUR BACKGROUND (everything you know about yourself right now) ===
${brief}`;

async function post(path, body) {
  const r = await fetch(BASE + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${path} -> ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

async function postInterview(body) {
  const res = await fetch(BASE + "/engine/interview", {
    method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`/engine/interview -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = await res.text();
  let done = null;
  for (const frame of text.split(/\r?\n\r?\n/)) {
    const ev = frame.match(/^event:\s*(.+)$/m); const da = frame.match(/^data:\s*([\s\S]*)$/m);
    if (ev && da && ev[1].trim() === "done") { try { done = JSON.parse(da[1]); } catch {} }
  }
  if (!done) throw new Error("interview stream had no done event");
  return done;
}

// Subject turn: drive the role-play model through the generic /v1/messages endpoint.
const subjectMsgs = [];
async function subjectReply(promptFromInterviewer) {
  subjectMsgs.push({ role: "user", content: promptFromInterviewer });
  const resp = await post("/v1/messages", {
    model: "",
    system: SUBJECT_SYSTEM,
    messages: subjectMsgs,
    max_tokens: 500,
  });
  const text = (resp.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  subjectMsgs.push({ role: "assistant", content: text });
  return text;
}

console.log(`Subject: ${personName} (${PROFILE}/${STAGE})  |  turns: ${TURNS}  |  server: ${BASE}`);

const opener =
  "Hello. I'd like to understand the kind of work you do and what you're good at. Tell me a little about yourself.";
let msg = await subjectReply(opener);
let state = {};
const log = [];

for (let i = 1; i <= TURNS; i++) {
  // interview (consume SSE, collect done payload)
  const done = await postInterview({ message: msg, state, debug: true });
  const spoken = done.text || "";
  // merge interviewer-owned slices into local state
  state = { ...state, transcript: done.stateAfter.transcript,
            session: { ...(state.session || {}), turnCount: done.stateAfter.session.turnCount } };
  // scribe (await it — the harness is sequential by design)
  const scribe = await post("/engine/scribe", { exchange: { user: msg, paar: spoken }, state, debug: true });
  state = { ...state, graph: scribe.stateAfter.graph, hypotheses: scribe.stateAfter.hypotheses,
            experiments: scribe.stateAfter.experiments, memory: scribe.stateAfter.memory,
            session: { ...state.session, currentFocus: scribe.stateAfter.session.currentFocus,
                       moveHistory: scribe.stateAfter.session.moveHistory } };
  const s = { legacyOps: 0, applied: (scribe.ops || []).length,
              appliedByType: (scribe.ops || []).reduce((a, o) => { a[o.op] = (a[o.op]||0)+1; return a; }, {}),
              parseErrors: [] };
  log.push({ turn: i, subject: msg, paar: spoken, ...s, latencyMs: null });

  console.log(`\n────────── TURN ${i} ──────────`);
  console.log(`SUBJECT: ${msg}`);
  console.log(`PAAR:    ${spoken}`);
  console.log(
    `ops: legacy=${s.legacyOps} appliedScribe=${s.applied} ${JSON.stringify(s.appliedByType)}` +
      (s.parseErrors.length ? " ERRORS:" + JSON.stringify(s.parseErrors) : "")
  );

  if (i < TURNS) msg = await subjectReply(spoken);
}

const finalNodes = state.graph?.nodes || [];
console.log(`\n══════════ SESSION SUMMARY ══════════`);
console.log(`turns: ${TURNS}  |  final turnCount: ${state.session?.turnCount}`);
console.log(`nodes mapped: ${finalNodes.length}`);
for (const n of finalNodes) {
  const legs = n.legs || {};
  const legCount = ["demonstrated", "limitation", "external"].filter((k) => (legs[k] || []).length).length;
  console.log(`  - [${n.trunk}] ${n.label} (conf=${n.confidence}, legs=${legCount}/3)`);
}
console.log(`hypotheses: ${(state.hypotheses || []).length}`);
for (const h of state.hypotheses || []) console.log(`  - (${h.type}) ${h.text.slice(0, 110)}`);
console.log(`experiments: ${(state.experiments || []).length}`);
console.log(`memory notes: ${(state.memory || []).length}`);
const totalLegacy = log.reduce((a, r) => a + r.legacyOps, 0);
const totalScribe = log.reduce((a, r) => a + r.applied, 0);
console.log(`\nlegacy ops emitted across session: ${totalLegacy}`);
console.log(`scribe ops applied across session: ${totalScribe}`);
