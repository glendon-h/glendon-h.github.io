const { TRUNKS } = require("./taxonomy");

function allBranches() {
  return TRUNKS.flatMap(t => t.branches);
}

function buildScribeTools() {
  const trunkEnum = TRUNKS.map(t => t.id);
  const branchEnum = allBranches();

  return [
    {
      name: "upsert_node",
      description:
        "Create or update a skill-graph node. Each trunk represents a different KIND of thing: abilities are natural capacities, skills are learned craft, knowledge is content expertise, work-styles are how the person operates, interests are what they move toward, contexts are environments where they thrive. Misfile a node into the wrong trunk and the combinatorial thesis breaks. Use only when you have at least one piece of evidence from the latest exchange. Pass an existing node id to update; omit id to create.",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description: "Required only when updating an existing node (use an id from existing_node_index in your context). Omit when creating."
          },
          trunk: { type: "string", enum: trunkEnum },
          branch: {
            type: "string",
            enum: branchEnum,
            description: "Must be a branch belonging to the chosen trunk."
          },
          label: { type: "string", description: "Leaf-node name in the user's framing when possible." },
          is_aspirational: { type: "boolean", default: false },
          evidence: {
            type: "array",
            minItems: 1,
            description: "At least one evidence item. Every item must carry an explicit leg classification.",
            items: {
              type: "object",
              properties: {
                leg: {
                  type: "string",
                  enum: ["demonstrated", "limitation", "external"],
                  description: "demonstrated = concrete instance under real conditions. limitation = honest gap/failure/avoidance. external = comparison to another person, benchmark, or context where the skill was tested against others."
                },
                summary: { type: "string", description: "Canonical phrasing (<=180 chars)." },
                anchor: { type: "string", description: "The user's actual words when available, otherwise the interviewer's observation." },
                source: {
                  type: "string",
                  enum: ["user_claim", "user_quote", "interviewer_observation", "artifact"],
                  description: "user_claim = user asserted it. user_quote = captured verbatim. interviewer_observation = Paar's observation about how the user answered. artifact = drawn from an uploaded document."
                }
              },
              required: ["leg", "summary", "source"]
            }
          },
          refusal: {
            type: "object",
            description: "Optional. Set when the user declined to engage with the probe on this node.",
            properties: {
              count: { type: "integer", minimum: 1 },
              notes: { type: "string" }
            },
            required: ["count"]
          }
        },
        required: ["trunk", "branch", "label", "evidence"]
      }
    },
    {
      name: "add_edge",
      description:
        "Declare a relationship between two existing nodes. Cross-trunk edges represent combinatorial value and are first-class. Same-trunk edges are weaker signal; use sparingly. For cross_trunk you MUST supply a note explaining why this combination is notable.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string", description: "Source node id from existing_node_index." },
          target: { type: "string", description: "Target node id from existing_node_index." },
          kind: { type: "string", enum: ["cross_trunk", "same_trunk"] },
          note: { type: "string", description: "Required for cross_trunk." }
        },
        required: ["source", "target", "kind"]
      }
    },
    {
      name: "log_hypothesis",
      description:
        "Record a suspicion, tension, avoidance pattern, or contradiction the interviewer noticed but couldn't fully confirm. Hypotheses are inward-facing epistemic record and feed the Hypothesis Log artifact.",
      parameters: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["suspicion", "tension", "avoidance", "contradiction"] },
          text: { type: "string" },
          evidence: { type: "string", description: "What grounds the suspicion." },
          target_node_ids: { type: "array", items: { type: "string" } }
        },
        required: ["type", "text", "evidence"]
      }
    },
    {
      name: "propose_experiment",
      description:
        "A concrete action the user could take to upgrade an inferred node to demonstrated, or to test whether an aspirational branch is real. Must target a specific node and a concrete time horizon. Vague 'someday' experiments are not permitted.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string" },
          target_node_id: { type: "string" },
          time_horizon: { type: "string", enum: ["this-week", "this-month", "this-quarter"] }
        },
        required: ["text", "target_node_id", "time_horizon"]
      }
    },
    {
      name: "note_memory",
      description:
        "A cross-session continuity note: an observation about pattern, defensive reflex, or follow-up thread that a future Paar session should pick up. Distinct from hypotheses — memory is about HOW the conversation has gone.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string" },
          kind: { type: "string", enum: ["observation", "pattern", "follow-up-thread"] },
          node_ref: { type: "string" }
        },
        required: ["text", "kind"]
      }
    },
    {
      name: "note_turn",
      description:
        "Record session-process facts about the exchange you just read: which sobering move Paar made, which node is now in focus, and whether the session has wrapped. This is descriptive bookkeeping (what happened), not a directive. Emit at most once per exchange. Omit fields that don't apply.",
      parameters: {
        type: "object",
        properties: {
          move: {
            type: "string",
            enum: ["evidence", "origin", "comparison", "transferability", "cost", "obsolescence", "falsifiability", "avoidance", "contradiction"],
            description: "The sobering move Paar made this turn, if identifiable."
          },
          focus: {
            type: "object",
            description: "The node Paar is now focused on.",
            properties: {
              trunk: { type: "string" },
              branch: { type: "string" },
              node_id: { type: "string", description: "An id from existing_node_index, or the id you just upserted." }
            }
          },
          session_complete: {
            type: "boolean",
            description: "True only if this exchange was a wrap/close (Paar delivered a closing synthesis or the user asked to stop/finish)."
          }
        }
      }
    }
  ];
}

module.exports = { allBranches, buildScribeTools };
