// Scripted demo turns used when the local model server is not running.
// The live interview path runs on the server engine; this module is the
// demo script only.

// ── Scripted demo turns (when the local model server is not running) ──
// This is a tiny, deterministic walk so a visitor can click through Paar
// without signing up for anything. It rotates through a few moves and
// produces a handful of nodes so the graph view isn't empty.

export const DEMO_SCRIPT = [
  {
    paar:
      "Take the first one you named. Tell me about the last time it was tested — not practiced, not rehearsed, tested. What actually happened?",
    ops: [
      { op: "move", id: "evidence", trunk: "skills" },
      { op: "focus", trunk: "skills", branch: "skills.analysis", nodeId: "skill.claim-1" },
      { op: "upsertNode", node: {
        id: "skill.claim-1", label: "Your first claim (demo)", kind: "leaf",
        trunk: "skills", branch: "skills.analysis"
      }}
    ]
  },
  {
    paar:
      "Name three people you know personally who are better than you at this. What specifically do they do that you don't?",
    ops: [
      { op: "move", id: "comparison", trunk: "skills" }
    ]
  },
  {
    paar:
      "I noticed that was the polished version. What's the unpolished one — where does this skill break down for you?",
    ops: [
      { op: "move", id: "falsifiability", trunk: "skills" },
      { op: "upsertNode", node: {
        id: "skill.claim-1", label: "Your first claim (demo)", kind: "leaf",
        trunk: "skills", branch: "skills.analysis",
        legs: { limitation: ["Acknowledged where the skill breaks down."] }
      }}
    ]
  },
  {
    paar:
      "What have you given up to get good at this? And what are you willing to give up to get better?",
    ops: [
      { op: "move", id: "cost", trunk: "skills" },
      { op: "logHypothesis", hypothesis: {
        type: "suspicion",
        text: "Demo user may be describing skill shaped by role, not identity.",
        evidence: "Answer hesitated on the cost question."
      }}
    ]
  },
  {
    paar:
      "Shift trunks. Name a knowledge domain you've built real depth in — not \"I know about\", but \"I could teach this to a skeptical audience\".",
    ops: [
      { op: "focus", trunk: "knowledge", branch: "knowledge.industry" },
      { op: "upsertNode", node: {
        id: "knowledge.domain-1", label: "A knowledge domain (demo)", kind: "leaf",
        trunk: "knowledge", branch: "knowledge.industry",
        legs: { demonstrated: ["Could teach this to a skeptical audience."] }
      }},
      { op: "addEdge", edge: {
        source: "skill.claim-1", target: "knowledge.domain-1", kind: "cross",
        note: "Skill × knowledge — demo cross-link"
      }}
    ]
  },
  {
    paar:
      "One last one for this sitting. What's a skill you've told yourself you'd develop but haven't? How long has it been on the list?",
    ops: [
      { op: "move", id: "avoidance", trunk: "skills" },
      { op: "upsertNode", node: {
        id: "aspire.skill-gap", label: "A skill on the \"someday\" list", kind: "leaf",
        trunk: "skills", branch: "skills.technical",
        isAspirational: true
      }},
      { op: "proposeExperiment", experiment: {
        text: "Schedule one 45-minute block this week to do the smallest real version of this, not a tutorial.",
        targetNodeId: "aspire.skill-gap"
      }}
    ]
  },
  {
    paar:
      "Good place to stop. You've given me enough on one skill, one knowledge domain, and one avoided goal. Come back when you've sat with that for a day — and we'll probe the second claim.",
    ops: [
      { op: "memory", text: "Ended session after 3 probes — skill, knowledge, aspirational gap." }
    ]
  }
];
