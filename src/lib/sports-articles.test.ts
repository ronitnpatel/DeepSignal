import { expect, it } from "vitest";
import { extractSportsSource, sportsSourceUrl } from "./sports-articles";

it("keeps approved article hosts and removes URL tracking parameters", () => {
  expect(sportsSourceUrl("https://www.skysports.com/football/coventry-vs-chelsea/559605?tracking=1")?.search).toBe("");
  expect(sportsSourceUrl("https://www.skysports.com/football/crystal-palace-vs-arsenal/stats/559606")).not.toBeNull();
  expect(sportsSourceUrl("https://www.skysports.com.example/football/coventry-vs-chelsea/559605")).toBeNull();
  expect(sportsSourceUrl("https://www.skysports.com/redirect")).toBeNull();
});

it("extracts date-matched form by team and excludes results after the report cutoff", () => {
  const url = new URL("https://www.skysports.com/football/coventry-city-vs-chelsea/559605");
  const row = (date: string, result: string) =>
    '<div class="sdc-site-last-games__result">' + result + ' <span class="sdc-site-last-games__date">' + date + '</span></div>';
  const column = (team: string, results: string) =>
    '<h3 class="sdc-site-last-games__team-name">' + team + '</h3>' + results;
  const html = "<main><h1>Coventry City vs Chelsea</h1><p>Sunday 27th December 2026</p><div class=\"sdc-site-last-games__teams\">" +
    column("Coventry", row("19 Dec 2026", "1-1 vs Bournemouth") + row("23 Dec 2026", "3-0 vs Brentford")) +
    column("Chelsea", row("12 Dec 2026", "3-3 vs Manchester City")) + "</div></main>";
  const source = extractSportsSource(html, url, ["Coventry City", "Chelsea"], "2026-12-27", new Date("2026-12-21T21:00:00Z"));
  expect(source).toMatchObject({ kind: "recent form", publisher: "Sky Sports" });
  expect(source?.excerpt).toContain("Coventry City results (listed from that team's perspective): 1-1 vs Bournemouth");
  expect(source?.excerpt).toContain("Chelsea results (listed from that team's perspective): 3-3 vs Manchester City");
  expect(source?.excerpt).not.toContain("Brentford");
  expect(extractSportsSource(html, url, ["Coventry City", "Chelsea"], "2026-12-28", new Date())).toBeNull();
});
it("extracts date-matched team updates without treating placeholders or betting tips as lineup evidence", () => {
  const url = sportsSourceUrl("https://www.thestatszone.com/coventry-vs-chelsea-preview-team-news-prediction-254412")!;
  const html = `<main><h1>Coventry vs Chelsea Preview: Team News &amp; Prediction</h1>
    <time datetime="2026-12-27T14:00:00Z">Sun 27 Dec</time><article>
    <time datetime="2026-12-22T12:31:00Z">Published Dec 22</time>
    <h2>Coventry team news</h2><p>Lineup details will appear after the press conference.</p>
    <h2>Chelsea team news</h2><p>Squad availability is to be confirmed.</p>
    <h2>Coventry vs Chelsea prediction</h2><p>This is an editorial betting tip.</p>
    </article></main>`;
  const teams = ["Coventry City", "Chelsea"];
  const asOf = new Date("2026-12-22T14:00:00Z");
  const source = extractSportsSource(html, url, teams, "2026-12-27", asOf);
  expect(source?.publishedAt).toBe("2026-12-22T12:31:00.000Z");
  expect(source?.excerpt).toContain("Coventry City team news: Lineup details will appear after the press conference.");
  expect(source?.excerpt).toContain("Chelsea team news: Squad availability is to be confirmed.");
  expect(source?.excerpt).not.toContain("betting tip");
  expect(extractSportsSource(html, url, teams, "2026-12-28", asOf)).toBeNull();
});
