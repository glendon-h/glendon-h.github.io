const MOVES = [
  { id: "evidence", name: "Evidence", threat: 1, purpose: "Force specificity.", prompt: "Tell me about the last time this skill was actually tested - not practiced, tested. What happened?" },
  { id: "origin", name: "Origin", threat: 1, purpose: "Trace where the self-claim comes from.", prompt: "When did you first decide you were good at this? Has that belief been tested since?" },
  { id: "comparison", name: "Comparison", threat: 2, purpose: "Force external reference points.", prompt: "Name three people you know personally who are better than you at this. What specifically do they do that you don't?" },
  { id: "transferability", name: "Transferability", threat: 2, purpose: "Test skill vs. institutional knowledge.", prompt: "Describe this in a completely different industry. What's left when you strip the context out?" },
  { id: "cost", name: "Cost", threat: 2, purpose: "Test depth of commitment.", prompt: "What have you given up to get good at this? What are you willing to give up to get better?" },
  { id: "obsolescence", name: "Obsolescence", threat: 3, purpose: "Test currency of expertise.", prompt: "When did you last do this in a real setting? How has the field changed since then, and have you kept up?" },
  { id: "falsifiability", name: "Falsifiability", threat: 3, purpose: "Force argument against self.", prompt: "If I interviewed someone who thought you were overrating yourself here, what would they point to?" },
  { id: "avoidance", name: "Avoidance", threat: 3, purpose: "Surface the aspiration/behavior gap.", prompt: "What's a skill you've told yourself you'd develop but haven't?" },
  { id: "contradiction", name: "Contradiction", threat: 4, purpose: "Cross-reference earlier answers.", prompt: "Earlier you said X. But you also said Y. Help me understand how both are true." }
];

module.exports = { MOVES };
