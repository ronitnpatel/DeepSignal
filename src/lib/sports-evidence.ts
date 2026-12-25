import { load } from "cheerio";
import type { Evidence } from "./evidence.ts";
import { premierLeagueTeam } from "./premier-league-results.ts";

export function fixtureTeams(description: string) {
  const fixture = description.split("\n", 1)[0].match(/(?:game|match|fixture) between (.{2,80}?) and (.{2,80}?)(?:,| originally | scheduled | on )/i);
  if (!fixture) return [];
  return fixture.slice(1).map((team) =>
    team.replaceAll("&", " and ").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim()
      .replace(/\s+(?:FC|AFC)$/i, ""));
}

const publishers = new Map([
  ["www.premierleague.com", "Premier League"],
  ["www.chelseafc.com", "Chelsea FC"],
  ["www.avfc.co.uk", "Aston Villa FC"],
]);

export function officialFixtureUrls(question: string, description: string): URL[] {
  const teams = fixtureTeams(description);
  const date = question.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (teams.length !== 2 || !teams.every(Boolean) || !date) return [];
  const urls: URL[] = [];
  for (const match of description.matchAll(/https:\/\/[^\s<>()]+/g)) {
    const url = URL.parse(match[0].replace(/[.,;]+$/, ""));
    if (url && publishers.has(url.hostname) && !url.username && !url.password && !url.port &&
      /^\/en\/(?:match|matches|news)\/.+/.test(url.pathname)) urls.push(url);
  }
  // Chelsea publishes date-specific fixture pages under this URL format.
  if (/premier league/i.test(description) && teams.some((team) => team.toLowerCase() === "chelsea")) {
    const slug = teams.map((team) =>
      team.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")).join("-vs-");
    urls.push(new URL("https://www.chelseafc.com/en/match/" + slug + "-english-premier-league-" + date));
  }
  return [...new Map(urls.map((url) => [url.href, url])).values()].slice(0, 3);
}

function extractLeagueSchedule(html: string, url: URL, teams: string[], date: string): Omit<Evidence, "id"> | null {
  const $ = load(html);
  const revised = $("h2,h3,h4,h5,h6").filter((_, heading) =>
    /^Revised fixtures \(all times \d{2}:\d{2} GMT unless stated\)$/i.test($(heading).text().trim())).first();
  const defaultKickoff = revised.text().match(/\b\d{2}:\d{2}\b/)?.[0];
  if (!defaultKickoff) return null;

  const range = $("p").toArray().map((paragraph) => $(paragraph).text().trim())
    .map((line) => line.match(/^Dates revealed for matches to be played from (\d{1,2} [A-Za-z]+) to (\d{1,2} [A-Za-z]+) (\d{4})$/i))
    .find(Boolean);
  if (!range) return null;
  const [, from, to, endYear] = range;
  const end = Date.parse(to + " " + endYear + " UTC");
  let start = Date.parse(from + " " + endYear + " UTC");
  if (start > end) start = Date.parse(from + " " + (Number(endYear) - 1) + " UTC");
  const fixtureDate = new Date(date + "T00:00:00Z");
  if (!(start <= fixtureDate.getTime() && fixtureDate.getTime() <= end)) return null;

  const day = new Intl.DateTimeFormat("en-GB", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
  }).format(fixtureDate);
  const fixtureRows = revised.nextUntil("h2,h3,h4,h5,h6").filter("p").toArray().flatMap((paragraph) => {
    const row = $(paragraph);
    const heading = row.children("strong").first().text().trim();
    if (heading !== day && heading !== day + " " + date.slice(0, 4)) return [];
    row.children("strong").first().remove();
    row.find("br").replaceWith("\n");
    return row.text().split("\n").map((line) => line.trim()).filter(Boolean);
  });
  for (const row of fixtureRows) {
    const fixture = row.match(/^(?:(\d{2}:\d{2}) )?(.+?) v (.+?)(?: \([^()]+\))?$/);
    if (!fixture || premierLeagueTeam(fixture[2]) !== premierLeagueTeam(teams[0]) ||
      premierLeagueTeam(fixture[3]) !== premierLeagueTeam(teams[1])) continue;
    const kickoff = date + "T" + (fixture[1] ?? defaultKickoff) + ":00Z";
    if (!Number.isFinite(Date.parse(kickoff))) return null;
    return {
      title: fixture[2] + " v " + fixture[3] + " | Premier League schedule",
      publisher: "Premier League", url: url.href, publishedAt: null, retrievedAt: new Date().toISOString(),
      kind: "official fixture", fixtureKickoff: kickoff,
      excerpt: "The Premier League schedules " + fixture[2] + " versus " + fixture[3] + " on " + date + ". " +
        "Kickoff " + (fixture[1] ?? defaultKickoff) + " GMT in the published schedule.",
    };
  }
  return null;
}

export async function officialFixtureEvidence(question: string, description: string, sourceUrls: string[] = []) {
  const teams = fixtureTeams(description);
  const date = question.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const urls = officialFixtureUrls(question, description);
  if (date && teams.length === 2 && /premier league/i.test(description)) {
    for (const value of sourceUrls) {
      const url = URL.parse(value);
      if (url?.origin === "https://www.premierleague.com" && !url.username && !url.password &&
        /^\/en\/news\/\d+(?:\/[a-z0-9-]+)?\/?$/.test(url.pathname) && !urls.some((candidate) => candidate.href === url.href)) {
        urls.push(url);
      }
    }
  }
  const results = await Promise.allSettled(urls.map(async (url): Promise<Omit<Evidence, "id"> | null> => {
    const response = await fetch(url, { signal: AbortSignal.timeout(7000), redirect: "error", cache: "no-store" });
    if (!response.ok) return null;
    const html = await response.text();
    if (date && url.hostname === "www.premierleague.com" && url.pathname.startsWith("/en/news/")) {
      return extractLeagueSchedule(html, url, teams, date);
    }
    const title = html.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim();
    if (!title || !teams.every((team) => title.toLowerCase().includes(team.toLowerCase()))) return null;
    // Use the dated match page for fixture identity only. It can contain live and post-match updates.
    if (!date || !url.pathname.endsWith("-" + date)) return null;
    const matchDate = new Date(date + "T00:00:00Z");
    if (!Number.isFinite(matchDate.getTime())) return null;
    const dateLabel = new Intl.DateTimeFormat("en-GB", {
      weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
    }).format(matchDate).replace(",", "");
    const fixtureDetails = [...html.replaceAll("&quot;", '"').matchAll(
      /"venue":"([^"<>]{1,100})","competition":"([^"<>]{1,60})","kickoffDate":"([^"]+)","kickoffTime":"(\d{2}:\d{2})"/g,
    )].filter((match) => match[3] === dateLabel);
    const details = new Set(fixtureDetails.map((match) => match[2] + ", " + match[1] + ", scheduled kickoff " + match[4] + " as listed by the club."));
    const schedule = details.size === 1 ? " " + [...details][0] : "";
    return {
      title, publisher: publishers.get(url.hostname)!, url: url.href, publishedAt: null,
      retrievedAt: new Date().toISOString(), kind: "official fixture",
      excerpt: "The official fixture page identifies " + teams.join(" versus ") + " on " + date + "." + schedule,
    };
  }));
  return results.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []);
}

export function sportsNewsPriority(url: string, description: string): number {
  const host = URL.parse(url)?.hostname.replace(/^www\./, "");
  if (!host) return 2;
  if (description.includes("https://" + host + "/") || description.includes("https://www." + host + "/") ||
      publishers.has("www." + host)) return 0;
  return ["bbc.com", "bbc.co.uk", "skysports.com", "espn.com", "theguardian.com"].includes(host) ? 1 : 2;
}
