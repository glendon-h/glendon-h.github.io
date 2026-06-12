const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { writeRun, RUN_DIR } = require("../../engine/run-log");

test("writeRun with persist:false returns the run object but writes no file", async () => {
  const before = fs.existsSync(RUN_DIR) ? fs.readdirSync(RUN_DIR).length : 0;
  const run = await writeRun({ id: "test-no-persist-001", model: "m", provider: "p" }, { persist: false });
  assert.equal(run.id, "test-no-persist-001");
  assert.equal(run.model, "m");
  assert.ok(run.ts, "still stamps ts");
  const after = fs.existsSync(RUN_DIR) ? fs.readdirSync(RUN_DIR).length : 0;
  assert.equal(after, before, "no new file written");
  assert.ok(!fs.existsSync(path.join(RUN_DIR, "test-no-persist-001.json")));
});

test("writeRun persists by default", async () => {
  const run = await writeRun({ id: "test-persist-002", model: "m", provider: "p" });
  assert.ok(fs.existsSync(path.join(RUN_DIR, "test-persist-002.json")));
  fs.unlinkSync(path.join(RUN_DIR, "test-persist-002.json")); // cleanup
});
