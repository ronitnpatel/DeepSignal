import { closeDatabase, databaseConfigured } from "../src/lib/database.ts";
import { syncForecastOutcomes } from "../src/lib/forecast-store.ts";

try {
  if (!databaseConfigured()) throw new Error("DATABASE_URL must be configured");
  const result = await syncForecastOutcomes();
  console.log(JSON.stringify(result));
  if (result.failed) process.exitCode = 1;
} catch {
  console.error("Could not sync forecast outcomes. Check the database configuration and connection.");
  process.exitCode = 1;
} finally {
  await closeDatabase();
}