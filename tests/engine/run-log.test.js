const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { writeRun, RUN_DIR } = require("../../engine/run-log");

test("writeRun with persist:false returns the run object but writes no file", async () => {
  const file = path.join(RUN_DIR, "test-no-persist-001.json");
  if (fs.existsSync(file)) fs.unlinkSync(file); // ensure clean precondition
  const run = await writeRun({ id: "test-no-persist-001", model: "m", provider: "p" }, { persist: false });
  assert.equal(run.id, "test-no-persist-001");
  assert.equal(run.model, "m");
  assert.ok(run.ts, "still stamps ts");
  assert.ok(!fs.existsSync(file), "no file written when persist:false");
});

test("writeRun persists by default", async () => {
  const file = path.join(RUN_DIR, "test-persist-002.json");
  try {
    const run = await writeRun({ id: "test-persist-002", model: "m", provider: "p" });
    assert.equal(run.id, "test-persist-002");
    assert.ok(fs.existsSync(file), "file written by default");
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});
