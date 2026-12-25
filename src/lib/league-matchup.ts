import { load } from "cheerio";
import type { ProviderMarket } from "./market-provider.ts";
import { fixtureTeams } from "./sports-evidence.ts";

export type League = "nfl" | "nba";
export type Matchup = { league: League; codes: string[]; teams: string[]; date: string; kickoff: string };
export const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const easternDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const monthDay = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

export function marketMatchup(market: ProviderMarket): Matchup | null {
  const slug = market.slug?.match(/^(nfl|nba)-([a-z0-9]+)-([a-z0-9]+)-\d{4}-\d{2}-\d{2}$/);
  if (!slug || !market.closes || !Number.isFinite(Date.parse(market.closes))) return null;
  const teams = market.outcomeLabel && market.oppositeOutcomeLabel
    ? [market.outcomeLabel, market.oppositeOutcomeLabel] : fixtureTeams(market.description);
  if (teams.length !== 2 || teams.some(team => !team.trim())) return null;
  return {
    league: slug[1] === "nba" ? "nba" : "nfl", codes: [slug[2], slug[3]], teams,
    date: easternDate.format(new Date(market.closes)), kickoff: market.closes,
  };
}

export function dateLabel(date: string) {
  return monthDay.format(new Date(date + "T00:00:00Z"));
}

export function mentions(value: string, phrase: string) {
  const words = (text: string) => " " + text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ";
  return words(value).includes(words(phrase));
}

async function officialResponse(url: URL, type: "html" | "pdf") {
  const response = await fetch(url, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6500),
    headers: { Accept: type === "html" ? "text/html" : "application/pdf" },
  });
  if (!response.ok || !response.headers.get("content-type")?.includes(type === "html" ? "text/html" : "application/pdf")) {
    throw new Error("Official source did not return " + type);
  }
  return response;
}

export async function officialHtml(url: URL) {
  return load(await (await officialResponse(url, "html")).text());
}

export async function officialPdf(url: URL) {
  const response = await officialResponse(url, "pdf");
  const limit = 3_000_000;
  if (Number(response.headers.get("content-length")) > limit || !response.body) throw new Error("Injury report is too large");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error("Injury report is too large");
    }
    chunks.push(value);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
