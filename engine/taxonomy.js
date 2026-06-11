const TRUNKS = [
  { id: "abilities", label: "Abilities", branches: ["abilities.cognitive", "abilities.verbal", "abilities.quantitative", "abilities.social", "abilities.psychomotor", "abilities.sensory"] },
  { id: "skills", label: "Skills", branches: ["skills.communication", "skills.analysis", "skills.execution", "skills.technical", "skills.design", "skills.leadership", "skills.teaching"] },
  { id: "knowledge", label: "Knowledge", branches: ["knowledge.industry", "knowledge.functional", "knowledge.technical", "knowledge.cultural", "knowledge.regulatory", "knowledge.methodological"] },
  { id: "work-styles", label: "Work Styles", branches: ["work.diligence", "work.persistence", "work.ambiguity", "work.autonomy", "work.collaboration", "work.stress", "work.integrity"] },
  { id: "interests", label: "Interests / Pulls", branches: ["interests.realistic", "interests.investigative", "interests.artistic", "interests.social", "interests.enterprising", "interests.conventional"] },
  { id: "contexts", label: "Contexts Where You Thrive", branches: ["contexts.stakes", "contexts.ambiguity", "contexts.structure", "contexts.team", "contexts.autonomy", "contexts.industry"] }
];

module.exports = { TRUNKS };
