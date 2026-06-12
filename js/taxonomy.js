// The six trunks, with predefined major branches underneath each.
// Leaf nodes are free-generated (Paar extracts them from user answers).
// The spine is predefined for cross-person comparability; branches honor uniqueness.

export const TRUNKS = [
  {
    id: "abilities",
    label: "Abilities",
    blurb: "Natural capacities — cognitive, social, physical.",
    color: "var(--trunk-abilities)",
    branches: [
      { id: "abilities.cognitive", label: "Cognitive" },
      { id: "abilities.verbal", label: "Verbal & written reasoning" },
      { id: "abilities.quantitative", label: "Quantitative & pattern" },
      { id: "abilities.social", label: "Social & interpersonal" },
      { id: "abilities.psychomotor", label: "Psychomotor & physical" },
      { id: "abilities.sensory", label: "Sensory & perceptual" }
    ]
  },
  {
    id: "skills",
    label: "Skills",
    blurb: "Learned craft and capabilities.",
    color: "var(--trunk-skills)",
    branches: [
      { id: "skills.communication", label: "Communication" },
      { id: "skills.analysis", label: "Analysis & research" },
      { id: "skills.execution", label: "Execution & delivery" },
      { id: "skills.technical", label: "Technical craft" },
      { id: "skills.design", label: "Design & creative" },
      { id: "skills.leadership", label: "Leadership & coordination" },
      { id: "skills.teaching", label: "Teaching & facilitation" }
    ]
  },
  {
    id: "knowledge",
    label: "Knowledge",
    blurb: "Content expertise.",
    color: "var(--trunk-knowledge)",
    branches: [
      { id: "knowledge.industry", label: "Industry / sector" },
      { id: "knowledge.functional", label: "Functional domain" },
      { id: "knowledge.technical", label: "Technical / scientific" },
      { id: "knowledge.cultural", label: "Cultural / historical" },
      { id: "knowledge.regulatory", label: "Regulatory / legal" },
      { id: "knowledge.methodological", label: "Methodological" }
    ]
  },
  {
    id: "work-styles",
    label: "Work Styles",
    blurb: "How you operate.",
    color: "var(--trunk-work-styles)",
    branches: [
      { id: "work.diligence", label: "Diligence & detail" },
      { id: "work.persistence", label: "Persistence" },
      { id: "work.ambiguity", label: "Comfort with ambiguity" },
      { id: "work.autonomy", label: "Autonomy & initiative" },
      { id: "work.collaboration", label: "Collaboration" },
      { id: "work.stress", label: "Stress tolerance" },
      { id: "work.integrity", label: "Integrity & judgment" }
    ]
  },
  {
    id: "interests",
    label: "Interests / Pulls",
    blurb: "What you move toward (RIASEC).",
    color: "var(--trunk-interests)",
    branches: [
      { id: "interests.realistic", label: "Realistic (tangible, physical)" },
      { id: "interests.investigative", label: "Investigative (analytic)" },
      { id: "interests.artistic", label: "Artistic (expressive)" },
      { id: "interests.social", label: "Social (helping, teaching)" },
      { id: "interests.enterprising", label: "Enterprising (persuading, building)" },
      { id: "interests.conventional", label: "Conventional (ordering, systematizing)" }
    ]
  },
  {
    id: "contexts",
    label: "Contexts Where You Thrive",
    blurb: "Environments and conditions that fit.",
    color: "var(--trunk-contexts)",
    branches: [
      { id: "contexts.stakes", label: "Stakes & urgency" },
      { id: "contexts.ambiguity", label: "Ambiguity level" },
      { id: "contexts.structure", label: "Structure & process" },
      { id: "contexts.team", label: "Team size & shape" },
      { id: "contexts.autonomy", label: "Autonomy granted" },
      { id: "contexts.industry", label: "Industry / regulation" }
    ]
  }
];

export function trunkById(id) {
  return TRUNKS.find(t => t.id === id) || null;
}

export function branchById(id) {
  for (const t of TRUNKS) {
    const b = t.branches.find(b => b.id === id);
    if (b) return { trunk: t, branch: b };
  }
  return null;
}

export function trunkColor(trunkId) {
  const t = trunkById(trunkId);
  return t ? t.color : "var(--ink-2)";
}

// Inverse for easy reference in system prompt / logic
export const TAXONOMY_SUMMARY = TRUNKS.map(t => ({
  id: t.id,
  label: t.label,
  branches: t.branches.map(b => ({ id: b.id, label: b.label }))
}));
