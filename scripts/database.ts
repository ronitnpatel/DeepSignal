import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { database, closeDatabase, pruneMarketSnapshots } from "../src/lib/database.ts";

const command = process.argv[2];
try {
  if (command === "migrate") {
    const directory = path.join(process.cwd(), "supabase", "migrations");
    const files = (await readdir(directory)).filter((f) => f.endsWith(".sql")).sort();
    const client = await database().connect();
    try {
      for (const file of files) {
        await client.query("begin");
        try {
          await client.query("select pg_advisory_xact_lock(74291031)");
          await client.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
          const existing = await client.query("select name from schema_migrations where name = $1", [file]);
          if (!existing.rowCount) {
            await client.query(await readFile(path.join(directory, file), "utf8"));
            await client.query("insert into schema_migrations(name) values ($1)", [file]);
            console.log("Applied " + file);
          }
          await client.query("commit");
        } catch (error) { await client.query("rollback"); throw error; }
      }
    } finally { client.release(); }
  } else if (command === "check") {
    await database().query("select 1 from market_snapshots limit 1");
    await database().query("select 1 from research_reports limit 1");
    console.log("Database connection and required tables are available.");
  } else if (command === "prune-snapshots") {
    const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const count = await pruneMarketSnapshots(cutoff);
    console.log("Deleted " + count + " market snapshots older than " + cutoff.toISOString() + ".");
  } else { throw new Error("Use migrate, check, or prune-snapshots"); }
} catch {
  console.error("Database operation failed. Check DATABASE_URL and the database migration state.");
  process.exitCode = 1;
} finally { await closeDatabase(); }