const { createAnthropicProvider } = require("./anthropic");
const { createOpenCodeGoProvider } = require("./opencode-go");

function resolveProvider(env = process.env) {
  const choice = (env.PAAR_PROVIDER || "").trim();
  let id;
  if (choice === "anthropic" || choice === "opencode-go") id = choice;
  else if (env.ANTHROPIC_API_KEY) id = "anthropic";
  else if (env.OPENCODE_GO_API_KEY) id = "opencode-go";
  else id = "anthropic";
  return id === "anthropic"
    ? createAnthropicProvider({ env })
    : createOpenCodeGoProvider({ env });
}

function resolveModel({ role, requestedModel, provider, env = process.env }) {
  if (provider.modelLocked) return provider.defaultModel;
  if (requestedModel) return requestedModel;
  const roleEnv = env[`PAAR_${String(role || "").toUpperCase()}_MODEL`];
  if (roleEnv) return roleEnv;
  if (env.PAAR_MODEL) return env.PAAR_MODEL;
  return provider.defaultModel;
}

module.exports = { resolveProvider, resolveModel };
