import { readFile } from "node:fs/promises";
import { closeDatabase, database } from "../src/lib/database.ts";

const captureJob = "deepsignal-polymarket-ingestion";
const retentionJob = "deepsignal-snapshot-retention";
const dashboardJob = "deepsignal-public-market-dashboard";
const researchJob = "deepsignal-public-research";
const jobs = [captureJob, retentionJob, dashboardJob, researchJob];

async function install() {
  const sql = await readFile(new URL("../supabase/hosted-ingestion.sql", import.meta.url), "utf8");
  const client = await database().connect();
  try {
    await client.query("begin");
    await client.query(sql);
    await client.query("select cron.schedule($1, $2, $3)", [
      captureJob, "*/15 * * * *", "select deepsignal_ingestion.capture()",
    ]);
    await client.query("select cron.schedule($1, $2, $3)", [
      retentionJob, "17 8 * * *", "select deepsignal_ingestion.prune_snapshots()",
    ]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally { client.release(); }
}

async function publishDashboard() {
  const sql = await readFile(new URL("../supabase/public-market-dashboard.sql", import.meta.url), "utf8");
  const client = await database().connect();
  try {
    await client.query("begin");
    await client.query(sql);
    const { rows: [result] } = await client.query("select deepsignal_ingestion.refresh_market_dashboard() as markets");
    await client.query("select cron.schedule($1, $2, $3)", [
      dashboardJob, "1,16,31,46 * * * *", "select deepsignal_ingestion.refresh_market_dashboard()",
    ]);
    await client.query("commit");
    console.log(JSON.stringify(result));
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally { client.release(); }
}

async function publishResearch() {
  const paths = ["../supabase/public-research-board.sql", "../supabase/hosted-forecast-settlements.sql"];
  const definitions = await Promise.all(paths.map(file => readFile(new URL(file, import.meta.url), "utf8")));
  const client = await database().connect();
  try {
    await client.query("begin");
    for (const sql of definitions) await client.query(sql);
    await client.query("select deepsignal_ingestion.refresh_research_board()");
    await client.query("select cron.schedule($1, $2, $3)", [
      researchJob, "2,17,32,47 * * * *",
      "select deepsignal_ingestion.settle_due_forecasts(); select deepsignal_ingestion.refresh_research_board()",
    ]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally { client.release(); }
}

async function status() {
  const db = database();
  const { rows: [installed] } = await db.query("select to_regclass('cron.job') is not null as cron");
  const { rows: [capture] } = await db.query(
    "select observed_at as captured_at, count(*)::int as markets from public.market_snapshots " +
      "where payload->>'ingestionSource' = 'supabase-hosted' group by observed_at order by observed_at desc limit 1",
  );
  const schedules = installed.cron ? (await db.query(
    "select j.jobname, j.schedule, j.active, run.status, run.start_time, run.end_time " +
      "from cron.job j left join lateral (select status, start_time, end_time from cron.job_run_details " +
      "where jobid = j.jobid order by runid desc limit 1) run on true " +
      "where j.jobname = any($1::text[]) order by j.jobname",
    [jobs],
  )).rows : [];
  console.log(JSON.stringify({ latestHostedCapture: capture ?? null, schedules }, null, 2));
}

try {
  switch (process.argv[2]) {
    case "install":
      await install();
      await status();
      break;
    case "publish-dashboard":
      await publishDashboard();
      await status();
      break;
    case "publish-research":
      await publishResearch();
      await status();
      break;
    case "status":
      await status();
      break;
    case "run": {
      const { rows: [capture] } = await database().query("select deepsignal_ingestion.capture() as markets");
      console.log(JSON.stringify(capture));
      break;
    }
    case "pause":
    case "resume": {
      const active = process.argv[2] === "resume";
      const result = await database().query(
        "select cron.alter_job(jobid, active := $2) from cron.job where jobname = any($1::text[])",
        [jobs, active],
      );
      if (!result.rowCount) throw new Error("No DeepSignal hosted ingestion jobs are installed");
      await status();
      break;
    }
    default:
      throw new Error("Use install, publish-dashboard, publish-research, status, run, pause, or resume");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Hosted ingestion command failed");
  process.exitCode = 1;
} finally { await closeDatabase(); }
