# Synthetic Profile Research Template

This document defines the research prompt and output structure for producing
historically grounded background packages used in downstream simulated
interviews. The researcher is not told about the downstream use, the
evaluation harness, or any scoring rubric.

## Design principles

- **Stage isolation by construction.** Each life stage is a separate file
  that stands alone, so it can be handed to a role-play agent without leaking
  future knowledge. Synthesis and cross-stage notes live in a separate
  metadata file that role-play agents never see.
- **Narrative over schema.** Each stage is a prose brief, not a deeply nested
  JSON form. Big schemas reward filler; prose rewards depth. Let length
  follow the evidence — write as much as the record supports and no more.
- **Evidence over plausibility.** Documented facts and quoted self-descriptions
  are preferred to inferred psychology. Thin stages are declared honestly,
  not padded.
- **Capability granularity.** Profiles describe concrete techniques, fluencies,
  and hands-on competencies — not just field labels.
- **Explicit epistemic horizon.** Every stage names what this person does NOT
  yet know about themselves, their field, and the world.

## Output: four files per person

```
profiles/{slug}/
  meta.json     # metadata, source quality, cross-stage synthesis, guardrails
  age20.md      # self-contained profile around age 20
  age30.md      # self-contained profile around age 30
  age40.md      # self-contained profile around age 40
```

Role-play agents downstream receive only the relevant `age{N}.md`. `meta.json`
is for the evaluation pipeline.

## Research prompt

Run this prompt one person at a time. It is intentionally generic — no mention
of Paar, skill graphs, scoring, or simulation infrastructure.

```text
You are preparing a historically grounded research package on a public figure.

Person: {{PERSON_NAME}}

Produce four artifacts:
1. meta.json — factual metadata, per-stage source quality, cross-stage
   synthesis, and global guardrails for downstream readers.
2. age20.md — self-contained narrative profile of this person around age 20.
3. age30.md — self-contained narrative profile around age 30.
4. age40.md — self-contained narrative profile around age 40.

Each stage file must be self-contained: written as if it were the only
document a future reader would ever see about this person. A reader of
age20.md must not learn anything this person did not yet know or do at
that age. Do not foreshadow. Do not let later fame color the framing.
Do not refer to other stage files.

Mode:
- Do not roleplay. Do not write in the person's voice.
- Do not speculate beyond the documented record.
- Do not optimize the output for any assessment, hiring tool, coaching
  tool, or personality simulation. Treat this as historical research.
- Avoid private medical, psychological, or family material unless it is
  central to the public historical record and well sourced.

Source expectations:
- Prefer biographies, autobiographies, primary documents, interviews,
  letters, speeches, institutional archives, and reputable historical work.
- Cite sources inline (Author, Year, p. X) or at the end of each section.
- Distinguish documented facts from reasonable inference. When inferring,
  say so and give the basis.
- Flag thin evidence, disputed claims, and retrospective myth-making.

Each stage .md file must contain the following sections, in this order:

1. Setting — where they live, when, who is around them, daily life,
   material conditions, work/study context.
2. Position in the world — their public identity at this moment; quoted
   documented self-descriptions with sources; what specific contemporaries
   said about them with sources.
3. Capabilities at this moment — concrete skills, techniques, and fluencies;
   what they can and cannot do hands-on; languages spoken and registers
   used; what is emerging vs. solid; tools and instruments they actually
   work with.
4. Active work and obsessions — what they are making, learning, chasing,
   reading, arguing about right now.
5. Worldview and beliefs — documented beliefs; political, religious,
   intellectual context they inhabit; what they think their work is for.
6. Constraints, pressures, failures — material, social, institutional;
   setbacks; open conflicts; what is going badly.
7. Relationships — mentors, peers, rivals, intimate ties, important
   absences.
8. Evidence and uncertainty — for THIS stage specifically: what is
   strongly documented, what is reasonable inference, what is thin;
   source quality at this age; disputes; myth-risk.
9. Epistemic horizon — what this person does NOT yet know at this age,
   about themselves, their field, and the world; future events, ideas,
   technologies, and vocabulary they have no access to; specific
   anachronisms a later reader must avoid attributing to them.
10. Representative material — 2–4 dated quotes with full citations;
    1–3 anecdotes or scenes with sources.
11. Sources used for this stage — bulleted list with type and notes.

Length: write as much as the historical record supports and no more.
Do not pad to hit a target. Do not truncate well-documented material to
hit one either. A thin stage should be short and honest; a thick stage
can be long.

meta.json schema:
{
  "person": {
    "name": "",
    "birth_year": null,
    "death_year": null,
    "primary_domains": [],
    "cultural_context": "",
    "one_line_historical_position": ""
  },
  "source_quality_by_stage": {
    "age_20": "high | medium | low | unrecoverable",
    "age_30": "high | medium | low | unrecoverable",
    "age_40": "high | medium | low | unrecoverable"
  },
  "best_sources": [
    {
      "title": "",
      "author_or_publisher": "",
      "type": "biography | autobiography | interview | archive | article | other",
      "covers_stages": [20, 30, 40],
      "notes": ""
    }
  ],
  "cross_stage_synthesis": {
    "stable_traits": [],
    "major_pivots": [],
    "recurring_constraints": [],
    "capability_inflection_points": [],
    "identity_inflection_points": []
  },
  "global_guardrails": {
    "forbidden_future_knowledge_by_stage": {
      "age_20": [],
      "age_30": [],
      "age_40": []
    },
    "voice_and_register_cautions": [],
    "cultural_anachronisms_to_avoid": []
  }
}

Thin-stage rule:
If a stage's source record cannot support a substantive evidence-based
profile, mark its source_quality as "low" or "unrecoverable" in
meta.json. Do not pad with speculation. Produce a shorter, honest
profile, and call out the gap explicitly in "Evidence and uncertainty."
A stage marked "unrecoverable" should still be written as far as the
record allows, with the gap declared.

Final check before returning:
- Each .md file makes sense on its own with no other context.
- No section in age20.md reframes the person through age-30 or age-40
  achievements.
- "Epistemic horizon" actually names specific concepts, events, or
  vocabulary, not just generic statements like "did not know the future."
- Quotes are dated and sourced.
```

## How downstream consumers use the package

- A role-play agent simulating this person at age N receives **only**
  `age{N}.md`. It never sees `meta.json` or other stage files.
- An evaluator scoring the interview receives `meta.json` and may receive
  other stage files for context. The evaluator is told the stage being
  judged.
- The `cross_stage_synthesis` and `global_guardrails` blocks exist to
  support evaluators and pipeline tooling, not the role-play agent.

This split is the leak-prevention mechanism. The structure does the work
so the prompt does not have to.

## Pilot strategy

Run three pilots before scaling to the full cohort. They are chosen to
stress different parts of the template, not just the easy case.

- **Marie Curie** — well-documented across all three stages; multi-domain;
  non-Anglophone; strong constraint narrative. Tests the baseline case.
- **Octavia Butler** — moderate documentation; age-20 record is thinner
  than later years; modern; tests whether the schema degrades honestly
  rather than padding.
- **Patrick Leigh Fermor** — eccentric trajectory; age-20 is an
  itinerant walk across Europe with episodic sourcing; tests whether the
  template handles non-institutional life paths.

After each pilot, check the quality checklist below. Tune the prompt
only after at least one thin-record pilot has been run.

## Quality checklist

A stage file passes if:

- It reads coherently with no other context.
- Nothing in it depends on knowing what this person did later in life.
- Capabilities are concrete (techniques, languages, instruments,
  fluency level), not just field labels.
- Documented self-descriptions are quoted, with sources.
- At least two quotes are dated and cited.
- "Epistemic horizon" names specific concepts, events, or vocabulary
  this person could not yet have used.
- "Evidence and uncertainty" honestly grades the source base for this
  stage, including thinness where it exists.
- The narrative includes failures and constraints, not only achievements.

A meta.json passes if:

- Per-stage source quality is graded independently.
- Cross-stage synthesis points to inflection events, not adjectives.
- Forbidden-future-knowledge entries are specific (e.g., "do not let
  age-20 Curie reference radioactivity, polonium, or radium; the term
  was coined later") rather than generic.

## Drop or downgrade

If two of three stages come back as "low" or "unrecoverable" after a
genuine effort, drop the person from the cohort and pick a replacement.
The cohort exists to test the downstream harness, not to force coverage
of figures the historical record cannot support.
