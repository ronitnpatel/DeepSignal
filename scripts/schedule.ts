import { spawn } from "node:child_process";

const minutes = Number(process.env.INGEST_INTERVAL_MINUTES ?? 15);
if (!Number.isFinite(minutes) || minutes < 1) throw new Error("Interval must be at least one minute");

const retentionEnabled = process.env.SNAPSHOT_RETENTION_ENABLED === "true" && Boolean(process.env.DATABASE_URL);
const day = 24 * 60 * 60 * 1000;
let lastPrunedAt: number | undefined;
let running = false;

function runScript(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", ...args], { stdio: "inherit" });
    child.once("error", (error) => {
      console.error(error.message);
      resolve(false);
    });
    child.once("exit", (code) => {
      if (code !== 0) console.error(args[0] + " exited with code " + code);
      resolve(code === 0);
    });
  });
}

async function ingest() {
  if (running) return;
  running = true;
  try {
    await runScript(["scripts/ingest.ts"]);
    if (retentionEnabled && (lastPrunedAt === undefined || Date.now() - lastPrunedAt >= day)) {
      if (await runScript(["scripts/database.ts", "prune-snapshots"])) lastPrunedAt = Date.now();
    }
  } finally {
    running = false;
  }
}

void ingest();
setInterval(() => void ingest(), minutes * 60_000);
