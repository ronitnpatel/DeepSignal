import { load } from "cheerio";
import type { Evidence } from "./evidence.ts";
import { fixtureTeams } from "./sports-evidence.ts";
import { premierLeagueTeam } from "./premier-league-results.ts";

const publishers = new Map([
  ["www.chelseafc.com", { name: "Chelsea FC", path: /^\/en\/news\/article\/[a-z0-9-]+\/?$/ }],
  ["www.premierleague.com", { name: "Premier League", path: /^\/en\/news\/\d+(?:\/[a-z0-9-]+)?\/?$/ }],
  ["www.thestatszone.com", { name: "The Stats Zone", path: /^\/[a-z0-9-]+-preview-team-news-prediction-\d+\/?$/ }],
  ["www.skysports.com", { name: "Sky Sports", path: /^\/football\/[a-z0-9-]+\/(?:stats\/)?\d+\/?$/ }],
]);

export function sportsSourceUrl(value: string): URL | null {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port ||
      !publishers.get(url.hostname)?.path.test(url.pathname)) return null;
  url.search = "";
  url.hash = "";
  return url;
}

const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const teamKey = (team: string) => team.toLowerCase().replace(/^coventry city$/, "coventry");
const mentionsTeam = (text: string, team: string) => {
  const name = teamKey(team).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("\\b" + name + "\\b", "i").test(text);
};

export function extractSportsSource(html: string, url: URL, teams: string[], fixtureDate: string, asOf: Date): Omit<Evidence, "id"> | null {
  const publisher = publishers.get(url.hostname);
  if (!publisher || teams.length !== 2) return null;
  const $ = load(html);
  const title = clean($("h1").first().text() || $("title").first().text());
  if (!title) return null;
  const publication = $('meta[property="article:published_time"]').attr("content") ||
    $('meta[itemprop="datePublished"]').attr("content") ||
    $('article time[datetime]').first().attr("datetime") ||
    html.match(/"datePublished"\s*:\s*"([^"]+)"/i)?.[1];
  const publicationTime = publication ? Date.parse(publication) : NaN;
  if (Number.isFinite(publicationTime) && publicationTime > asOf.getTime()) return null;

  let excerpt: string;
  let kind: Evidence["kind"];
  if (url.hostname === "www.skysports.com") {
    const titleTeams = title.split(/[;|]/, 1)[0].split(/\s+v(?:s\.?)?\s+/i).map(premierLeagueTeam);
    const matchesTitle = titleTeams.length === 2 && teams.every((team, index) => premierLeagueTeam(team) === titleTeams[index]);
    if (!matchesTitle && !teams.every((team) => mentionsTeam(title, team))) return null;
    const body = clean($("main").text()).replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/g, "$1");
    const date = new Date(fixtureDate + "T00:00:00Z");
    if (!Number.isFinite(date.getTime())) return null;
    const longDate = new Intl.DateTimeFormat("en-GB", {
      day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
    }).format(date);
    if (!body.includes(longDate)) return null;
    const form = teams.map((team) => {
      const heading = $(".sdc-site-last-games__teams .sdc-site-last-games__team-name")
        .filter((_, element) => premierLeagueTeam(clean($(element).text())) === premierLeagueTeam(team) ||
          mentionsTeam($(element).text(), team)).first();
      const results = heading.nextUntil(".sdc-site-last-games__team-name", ".sdc-site-last-games__result")
        .toArray().flatMap((row) => {
        const item = $(row);
        const played = clean(item.find(".sdc-site-last-games__date").text());
        const dateOfMatch = Date.parse(played + " UTC");
        if (!Number.isFinite(dateOfMatch) || dateOfMatch >= date.getTime() || dateOfMatch >= asOf.getTime()) return [];
        return [clean(item.text())];
      }).slice(0, 3);
      return results.length ? team + " results (listed from that team's perspective): " + results.join(" | ") : "";
    }).filter(Boolean);
    if (form.length === 0) return null;
    excerpt = form.join("\n");
    kind = "recent form";
  } else if (url.hostname === "www.thestatszone.com") {
    if (!teams.every((team) => mentionsTeam(title, team))) return null;
    const exactFixture = $("main time[datetime]").toArray().some((time) =>
      $(time).attr("datetime")?.startsWith(fixtureDate + "T") && $(time).closest("article").length === 0);
    if (!exactFixture) return null;
    const updates = teams.flatMap((team) => {
      const heading = $("article h2, main h2").filter((_, element) =>
        /team news/i.test($(element).text()) && mentionsTeam($(element).text(), team)).first();
      const passages = heading.nextUntil("h2,h3").filter("p,ul,ol").toArray()
        .map((item) => clean($(item).text())).filter(Boolean).slice(0, 3);
      return passages.length ? [team + " team news: " + passages.join(" ")] : [];
    });
    if (!updates.length) return null;
    excerpt = updates.join("\n").slice(0, 1800);
    kind = "sports reporting";
  } else {
    const paragraphs = $("article p, main p").toArray().map((p) => clean($(p).text())).filter(Boolean);
    const description = clean($('meta[name="description"]').attr("content") ?? "");
    const relevant = [...new Set([description, ...paragraphs])]
      .filter((text) => teams.every((team) => mentionsTeam(title + " " + text, team)))
      .slice(0, 6);
    if (!relevant.length) return null;
    excerpt = relevant.join("\n").slice(0, 1800);
    kind = "sports reporting";
  }

  return {
    title, publisher: publisher.name, url: url.href,
    publishedAt: Number.isFinite(publicationTime) ? new Date(publicationTime).toISOString() : null,
    retrievedAt: asOf.toISOString(), excerpt, kind,
  };
}

export async function readSportsSources(question: string, description: string, values: string[]) {
  const fixtureDate = question.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const teams = fixtureTeams(description);
  if (!fixtureDate || teams.length !== 2) return [];
  const urls = [...new Set(values.map((value) => sportsSourceUrl(value)?.href).filter(Boolean))].slice(0, 4);
  const results = await Promise.allSettled(urls.map(async (href) => {
    if (!href) return null;
    const url = new URL(href);
    const response = await fetch(url, { signal: AbortSignal.timeout(7000), redirect: "error", cache: "no-store" });
    if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return null;
    return extractSportsSource(await response.text(), url, teams, fixtureDate, new Date());
  }));
  return results.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []);
}
