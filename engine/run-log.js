const fs = require("node:fs/promises");
const path = require("node:path");

const RUN_DIR = path.join(__dirname, "..", ".paar-runs");

async function writeRun(run, { persist = true } = {}) {
  const id = run.id || `${new Date().toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(16).slice(2, 8)}`;
  const full = { id, ts: new Date().toISOString(), ...run };
  if (persist) {
    await fs.mkdir(RUN_DIR, { recursive: true });
    await fs.writeFile(path.join(RUN_DIR, `${id}.json`), JSON.stringify(full, null, 2));
  }
  return full;
}

async function listRuns() {
  try {
    const files = await fs.readdir(RUN_DIR);
    const runs = [];
    for (const file of files.filter(f => f.endsWith(".json")).sort().reverse().slice(0, 100)) {
      const data = JSON.parse(await fs.readFile(path.join(RUN_DIR, file), "utf8"));
      runs.push({ id: data.id, ts: data.ts, model: data.model, provider: data.provider, error: data.error || null, parseErrors: data.parse?.errors || [] });
    }
    return runs;
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

async function readRun(id) {
  const safe = path.basename(id).replace(/\.json$/, "");
  return JSON.parse(await fs.readFile(path.join(RUN_DIR, `${safe}.json`), "utf8"));
}

module.exports = { RUN_DIR, writeRun, listRuns, readRun };
