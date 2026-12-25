import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ResearchReport } from "./research-graph.ts";
import { databaseConfigured, saveResearchReport, storedReport, storedRecentReports } from "./database.ts";

import { publicMarketDataConfigured } from "./public-market-data.ts";
import { publicResearch } from "./public-research.ts";

const directory = () => path.join(process.cwd(), ".data", "reports");
export async function persistResearchReport(report: ResearchReport) {
  const id = report.market.id;
  if (!/^\d+$/.test(id)) throw new Error("Invalid report market ID");
  const inDatabase = databaseConfigured();
  if (inDatabase) await saveResearchReport(report);
  const temporary = path.join(directory(), `${id}.${randomUUID()}.tmp`);
  try {
    await mkdir(directory(), { recursive: true });
    await writeFile(temporary, JSON.stringify(report, null, 2), { flag: "wx" });
    await rename(temporary, path.join(directory(), `${id}.json`));
  } catch (error) {
    if (!inDatabase) throw error;
    console.error("The report was saved in PostgreSQL but its local copy could not be written.");
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

export async function getReport(id: string, reportId?: string): Promise<ResearchReport | null> {
  if (!/^\d+$/.test(id)) return null;
  if (reportId !== undefined && !/^[1-9]\d{0,18}$/.test(reportId)) return null;
  if (databaseConfigured()) return storedReport(id, reportId);
  if (reportId === undefined) {
    try { return JSON.parse(await readFile(path.join(directory(), `${id}.json`), "utf8")) as ResearchReport; }
    catch { /* A deployed instance reads published reports below. */ }
  }
  if (!publicMarketDataConfigured()) return null;
  const { reports } = await publicResearch();
  return reports.find(entry => entry.report.market.id === id &&
    (reportId === undefined ? entry.listed : entry.reportId === reportId))?.report ?? null;
}
export async function recentReports(): Promise<ResearchReport[]> {
  if (databaseConfigured()) return storedRecentReports();
  if (publicMarketDataConfigured()) {
    const { reports } = await publicResearch();
    return reports.filter(entry => entry.listed).map(entry => entry.report);
  }
  try {
    const files = await readdir(directory());
    const reports = await Promise.all(files.filter((f) => /^\d+\.json$/.test(f)).map((f) => getReport(f.slice(0,-5))));
    return reports.filter((r): r is ResearchReport => r !== null)
      .sort((a,b) => b.generatedAt.localeCompare(a.generatedAt)).slice(0,10);
  } catch { return []; }
}
