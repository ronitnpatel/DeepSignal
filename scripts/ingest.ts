import { mkdir, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { focusedMarketCount } from "../src/lib/market-focus.ts";
import { PolymarketProvider, observations } from "../src/lib/market-provider.ts";
import { databaseConfigured, saveMarkets, closeDatabase } from "../src/lib/database.ts";
import { syncForecastOutcomes } from "../src/lib/forecast-store.ts";

try {
  const markets = await new PolymarketProvider().discoverFocused(focusedMarketCount, 2);
  if (!markets.length) throw new Error("No binary markets returned; keeping the previous snapshot");
  if (databaseConfigured()) await saveMarkets(markets);
  const capturedAt = new Date().toISOString();
  const directory = path.join(process.cwd(), ".data");
  await mkdir(directory, { recursive: true });
  const snapshot = JSON.stringify({ capturedAt, markets, observations: markets.flatMap(observations) });
  await writeFile(path.join(directory, `snapshot-${capturedAt.replace(/[:.]/g, "-")}.json`), snapshot);
  await writeFile(path.join(directory, "latest.tmp"), snapshot);
  await rename(path.join(directory, "latest.tmp"), path.join(directory, "latest.json"));
  console.log(`Captured ${markets.length} binary markets at ${capturedAt}${databaseConfigured() ? " in PostgreSQL and locally" : " locally"}`);
  if (databaseConfigured()) {
    try {
      const result = await syncForecastOutcomes();
      if (result.checked) console.log("Forecast settlement check", result);
    } catch { console.error("Could not check forecast settlements. Snapshot ingestion succeeded."); }
  }
} finally { await closeDatabase(); }