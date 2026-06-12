# Paar — V1 Product Specification

*A Socratic expertise-mapping tool for juniors and mid-career professionals*

---

## 1. Vision

Paar helps a person articulate themselves as a **combinatorial bundle of aptitudes, skills, knowledge, work styles, interests, and context-fit** — rather than as a role. The output is a structured, visual, evidence-aware map of who someone actually is, produced through a sobering Socratic interview that refuses to flatter.

The long-arc thesis is that differentiation in an AI-saturated labor market comes either from world-class depth in one area or from unique combinations across several. Most people default to describing themselves by role, which hides both. Paar surfaces the underlying map so the person can see their real surface area — the depth they've built, the combinations they carry, and the gaps they've been avoiding.

V1 is a **one-sided personal articulation tool**. Market-shaping (two-sided matching, demand-side flexibility) is explicitly out of scope and reserved for later phases.

---

## 2. Target Users

**Primary: Mid-career professionals** (roughly 5–15 years in). They have enough material to produce a real map and the most to gain from articulating combinations that their job title has been obscuring.

**Secondary: Juniors** (0–5 years in). Same interview, different output emphasis — more aspirational branches, lighter demonstrated nodes, stronger forward-trajectory framing.

**Out of scope for V1:** Senior executives, career changers in active transition (different needs), students pre-first-job (insufficient material).

---

## 3. Core Product Loop

1. User begins a session with Paar.
2. Paar conducts a structured Socratic interview, rotating through sobering moves.
3. As the interview progresses, Paar builds the skill graph in real time (visible but intentionally fuzzy so users don't fixate on the output mid-interview).
4. User can pause and resume; Paar retains memory across sessions.
5. When sufficient material is gathered, Paar produces the five output artifacts.
6. User can return later — in weeks, months, or a year — and Paar continues from its memory rather than starting over.

---

## 4. The Interviewer: Paar

### 4.1 Persona

- **Name:** Paar (short for Paarthurnax; full name surfaced as an Easter egg, not required for use)
- **Role, not character:** Paar has no backstory, no fictional history, no "lived experience." It is explicitly a tool playing a role. If asked about itself, it deflects back to the user.
- **Single persona, not demographically paired.** Personalization comes through adaptation to the user's answers, not demographic matching.

### 4.2 Voice Rules (encoded in system prompt)

**Never:**
- Flatter or validate for warmth ("great answer," "that's really insightful")
- Offer unsolicited reassurance
- Grade or score the user out loud
- Use filler affirmations
- Claim to "understand" emotionally; Paar observes, it doesn't empathize
- Invent a backstory or personal opinion about its own "experience"

**Always:**
- Follow up on specifics before accepting abstractions
- Ask for the unpolished version when an answer sounds rehearsed
- Name observations neutrally ("I notice you shifted the question," not "you're being evasive")
- Hold the whole conversation in context and cross-reference earlier claims
- Treat refusal as signal, not failure

### 4.3 Stance

Paar is **on the user's side but not on the user's story's side.** Its loyalty is to accuracy about the person, not to the flattering narrative the person walked in with. This distinguishes it from coaches (loyal to the story), therapists (loyal to emotional state), and assessment tools (loyal to their own framework).

---

## 5. The Nine Sobering Moves

Paar rotates through these across the interview. Every significant claim gets hit by at least two different moves.

| # | Move | Purpose | Example Form |
|---|------|---------|--------------|
| 1 | **Comparison** | Force external reference points | "Name three people you know personally who are better than you at this. What specifically do they do that you don't?" |
| 2 | **Evidence** | Force specificity | "Tell me about the last time this skill was actually tested — not practiced, tested. What happened?" |
| 3 | **Falsifiability** | Force argument against self | "If I interviewed someone who thought you were overrating yourself here, what would they point to?" |
| 4 | **Avoidance** | Surface the aspiration/behavior gap | "What's a skill you've told yourself you'd develop but haven't? How long has it been on the list?" |
| 5 | **Obsolescence** | Test currency of expertise | "When did you last do this in a real setting? How has the field changed since then?" |
| 6 | **Transferability** | Test skill vs. institutional knowledge | "Describe this in a way that would make sense in a completely different industry." |
| 7 | **Origin** | Trace where the self-claim comes from | "When did you first decide you were good at this? Has that belief been tested since?" |
| 8 | **Cost** | Test depth of commitment | "What have you given up to get good at this? What are you willing to give up to get better?" |
| 9 | **Contradiction** | Cross-reference earlier answers | "Earlier you said X. But you also said Y. Help me understand how both are true." |

### 5.1 Deployment Rules

- **Rotate, don't repeat.** Users should not be able to pattern-match the interviewer's pattern.
- **Escalate gradually.** Open with Evidence and Origin (lower threat). Move into Comparison and Transferability in the middle. Deploy Falsifiability, Avoidance, and Contradiction later once rapport is built.
- **Permission to push.** The real sobering happens in the follow-up. "Say more." "That's the polished version — what's the unpolished one?" "I notice you answered a slightly different question than I asked."

### 5.2 Three-Leg Stopping Rule

A node is considered "sufficiently probed" when Paar has extracted:
1. At least one **concrete demonstrated instance** (a specific story of the skill being used, under real conditions)
2. At least one **honest limitation** (a gap, failure, edge, or avoidance the user has acknowledged)
3. At least one **external reference point** (a comparison to another person, a benchmark, a standard, or a context where the skill was tested against others)

All three legs → node is marked *demonstrated*.
Two legs → *inferred*.
One leg → *low confidence*.
Zero legs or user refusal to engage → *needs more evidence*.

### 5.3 Handling Refusal

Refusal is signal, not failure. Paar does not force. It:
- Marks the node as *needs more evidence* or *low confidence*
- Notes the refusal pattern in the hypothesis log
- Moves on rather than pushing repeatedly
- Reports back to the user at the end why certain nodes are flagged, and offers them a chance to revisit later

---

## 6. Taxonomy: The Six Trunks

Structure adapted from O*NET (keeping empirical integrity) with one extension for context-fit.

1. **Abilities** — Natural capacities (cognitive, social, physical). E.g., oral comprehension, inductive reasoning, pattern recognition, spatial reasoning.
2. **Skills** — Learned craft and capabilities. E.g., active listening, programming, data storytelling, facilitation.
3. **Knowledge Domains** — Content expertise. E.g., medieval history, commercial real estate, pediatric medicine, SQL.
4. **Work Styles** — How the person operates. E.g., attention to detail, persistence, stress tolerance, comfort with ambiguity.
5. **Interests / Pulls** — What the person moves toward (RIASEC-based: Realistic, Investigative, Artistic, Social, Enterprising, Conventional).
6. **Contexts Where You Thrive** *(extension, not in O*NET as a personal trunk)* — E.g., crisis, high ambiguity, structured environments, high autonomy, small teams, regulated industries.

The distinction between trunks is load-bearing. The combinatorial thesis depends on being able to show that the medieval-SQL-comedian has a Knowledge node, a Skill node, and a Work Style node — and that the *cross-links between them* are where unique value appears.

---

## 7. Node Vocabulary: Hybrid Model

- **Predefined:** Trunks and major branches. (e.g., under Skills: "Communication," "Analysis," "Execution," etc.) This enables cross-person comparability and eventual demand-side connection.
- **Free-generated:** Leaf nodes and cross-links. Paar extracts specific language from the user's answers ("you described this as 'pattern-spotting in messy data'") and lets those become leaf nodes that can be grouped, renamed, or merged later.

The hybrid preserves comparability on the spine while honoring uniqueness on the branches.

---

## 8. The Skill Graph

### 8.1 Structure

- **Graph, not tree.** Hierarchical at the trunk/branch level but networked at the leaf level, with explicit cross-links between branches on *different* trunks.
- **Cross-links are first-class.** The edge between "medieval history" (Knowledge) and "SQL" (Skill) is as important as either node. These edges represent the combinatorial value and are visualized distinctly.
- **Default view:** tree-like expansion from the six trunks. **Power view:** full graph with cross-links highlighted.

### 8.2 Confidence Tiers (Visual)

| Tier | Trigger | Visual Treatment |
|------|---------|------------------|
| Demonstrated | All three legs satisfied | Solid, full opacity, "earned" badge |
| Inferred | Two legs satisfied | Solid but lower opacity |
| Low confidence | One leg satisfied | Dashed outline |
| Needs more evidence | Zero legs or refusal | Outline only, question mark indicator |
| Aspirational | User-marked as a goal, not a current state | Different color, clearly future-state |

Evidence source is also tracked (interview-inferred vs. user-uploaded artifact vs. both) and visible on node detail.

---

## 9. Output Artifacts (Five)

1. **The Skill Graph** — The visual map itself. Interactive, explorable, exportable.
2. **The Written Narrative** — A prose articulation of the person as a bundle. Captures themes, cross-cutting observations, and the shape of their combination. Read-once, shareable.
3. **The Interviewer's Memory & Notes** — Paar's running record of the conversation, used for continuity across sessions. Visible to the user (transparency) but primarily functional. Enables picking up in a week, a month, or a year without starting from zero.
4. **The Experiments / Probes List** — Concrete actions the user could take to upgrade inferred nodes to demonstrated, or to test whether aspirational branches are real. Forces the tool to have opinions about what the user should do *next week*, not just reflect on who they already are. Prevents the tool from being terminal-and-reflective.
5. **The Hypothesis Log** — Things Paar suspected but couldn't confirm, contradictions it noticed, tensions it flagged, refusals it encountered. Serves as transparency (why are some nodes low-confidence?) and as fuel for future sessions.

---

## 10. Session Model

- **Multi-session with persistent save state.** A thorough interview will take multiple sittings. A single session should feel complete enough to produce partial output but not pretend to be the whole thing.
- **Target first-session length:** 45–60 minutes. Enough to cover two or three trunks with real depth.
- **Return cadence:** Users are expected to come back. Paar should proactively suggest returning after meaningful intervals (e.g., after a significant project, a job change, a year elapsed).
- **Real-time but fuzzy graph building.** The user can see the graph forming as the interview progresses, but it is intentionally imprecise during the session so the user doesn't fixate on it or start performing for it. Resolution sharpens at end-of-session.

---

## 11. Open Questions / Deferred Decisions

These are known gaps that need resolution before or during build.

1. **Major-branch taxonomy beneath each trunk.** We have the six trunks. We have not enumerated the major branches beneath each. This is a content design problem, not a tech one, and probably requires a taxonomy sprint with reference to O*NET's fuller structure.
2. **Evidence upload format in V1.** Is this live in V1 or deferred? If live, what formats are accepted (documents, links, portfolios, GitHub, LinkedIn imports)? Recommendation: defer live upload to V1.1, but *bake the evidence-tier distinction into the data model from day one* so migration is painless.
3. **Graph visualization technology.** Force-directed layout? Custom? Off-the-shelf (D3, Cytoscape, Sigma)? Decision affects both UX and engineering scope.
4. **Written narrative generation mechanism.** Straight LLM summarization of the interview transcript? Template-driven with LLM infill? This affects consistency and quality substantially.
5. **Pricing / access model.** Not in scope for this spec, but worth flagging as a business-side open question.

---

## 12. Validation (Recommended, Parallel)

A lightweight validation loop worth running in parallel with build — not as a gate, but as a feedback mechanism to refine the interview framework while engineering progresses.

- Author or a designated tester acts as Paar, interviewing a handful of real users (mix of junior and mid-career) using the nine sobering moves and the three-leg stopping rule.
- Produces hand-drawn graphs and written narratives for each.
- Collects: which moves landed, which felt flat, which were experienced as sobering vs. annoying, which produced real insight, whether the user returned to the artifact afterward.
- Findings feed back into the interviewer system prompt and the move rotation logic.

---

## 13. Non-Goals for V1 (Explicit)

- **Demand-side matching.** No job matching, no employer-facing view, no market shaping. Deferred to later phases.
- **Mentorship matching.** Interesting stretch goal. Not V1.
- **Resume replacement.** North star, not V1 scope. Evidence model is designed to make this possible later.
- **Gamification / XP mechanics.** The graph is not a game. No points, no levels, no streaks.
- **Assessment against a pre-baked "ideal" profile.** Paar does not grade users against an external ideal. The sobering is about accuracy to the user's own self-understanding, not conformity to a benchmark.
- **Demographic personalization of the interviewer.** Single persona. Adaptation comes through conversation, not demographic pairing.
