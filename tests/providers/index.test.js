const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolveProvider, resolveModel } = require("../../providers");

test("PAAR_PROVIDER wins when set", () => {
  assert.equal(resolveProvider({ PAAR_PROVIDER: "opencode-go", ANTHROPIC_API_KEY: "a" }).id, "opencode-go");
  assert.equal(resolveProvider({ PAAR_PROVIDER: "anthropic", OPENCODE_GO_API_KEY: "o" }).id, "anthropic");
});

test("inference: ANTHROPIC_API_KEY wins, then OPENCODE_GO_API_KEY, else anthropic unconfigured", () => {
  assert.equal(resolveProvider({ ANTHROPIC_API_KEY: "a", OPENCODE_GO_API_KEY: "o" }).id, "anthropic");
  assert.equal(resolveProvider({ OPENCODE_GO_API_KEY: "o" }).id, "opencode-go");
  const fallback = resolveProvider({});
  assert.equal(fallback.id, "anthropic");
  assert.equal(fallback.configured, false);
});

test("resolveModel: locked > requested > role env > PAAR_MODEL > provider default", () => {
  const provider = { modelLocked: false, defaultModel: "default-m" };
  const locked = { modelLocked: true, defaultModel: "locked-m" };
  assert.equal(resolveModel({ role: "interviewer", requestedModel: "req", provider: locked, env: {} }), "locked-m");
  assert.equal(resolveModel({ role: "interviewer", requestedModel: "req", provider, env: { PAAR_INTERVIEWER_MODEL: "role-m" } }), "req");
  assert.equal(resolveModel({ role: "interviewer", requestedModel: "", provider, env: { PAAR_INTERVIEWER_MODEL: "role-m", PAAR_MODEL: "global-m" } }), "role-m");
  assert.equal(resolveModel({ role: "scribe", requestedModel: "", provider, env: { PAAR_MODEL: "global-m" } }), "global-m");
  assert.equal(resolveModel({ role: "scribe", requestedModel: "", provider, env: {} }), "default-m");
});
