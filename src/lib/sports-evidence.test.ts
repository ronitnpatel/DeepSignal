import { afterEach, expect, it, vi } from "vitest";
import { fixtureTeams, officialFixtureEvidence, officialFixtureUrls, sportsNewsPriority } from "./sports-evidence";

const question = "Will Chelsea FC win on 2026-12-21?";
const rules = "In the upcoming Premier League game between Chelsea FC and Aston Villa FC, originally scheduled for Monday.";

afterEach(() => vi.unstubAllGlobals());
it("uses a dated official club page and ignores untrusted market-rule URLs", () => {
  const urls = officialFixtureUrls(question, rules + "\nhttps://www.premierleague.com.example/en/match/fake");
  expect(urls.map((url) => url.href)).toEqual([
    "https://www.chelseafc.com/en/match/chelsea-vs-aston-villa-english-premier-league-2026-12-21",
  ]);
  expect(sportsNewsPriority("https://www.premierleague.com/en/news/example", rules)).toBeLessThan(
    sportsNewsPriority("https://www.bbc.com/sport", rules));
});
it("only accepts a dated fixture when its title confirms both teams", async () => {
  const fetchPage = vi.fn()
    .mockResolvedValueOnce(new Response("<title>Chelsea v Arsenal</title>"))
    .mockResolvedValueOnce(new Response("<title>Chelsea v Aston Villa | Official Site</title>"));
  vi.stubGlobal("fetch", fetchPage);
  expect(await officialFixtureEvidence(question, rules)).toEqual([]);
  expect(await officialFixtureEvidence(question, rules)).toEqual([
    expect.objectContaining({ publisher: "Chelsea FC", kind: "official fixture" }),
  ]);
  expect(fetchPage).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "error" }));
});

it("uses the official schedule only for the listed date and home/away order", async () => {
  const schedule = "https://www.premierleague.com/en/news/4713230";
  const page = `<main>
    <p>Dates revealed for matches to be played from 26 December to 7 January 2027</p>
    <h5>Revised fixtures (all times 15:00 GMT unless stated)</h5>
    <p><strong>Saturday 26 December</strong><br>20:00 Newcastle v Man City (Sky Sports)</p>
    <p><strong>Sunday 27 December</strong><br>16:30 Man Utd v Nott'm Forest (Sky Sports)</p>
    <p><strong>Thursday 7 January 2027</strong><br>20:00 Man Utd v Newcastle (Sky Sports)</p>
  </main>`;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(page)));
  const fixture = "In the upcoming Premier League match between Newcastle United FC and Manchester City FC, originally scheduled for Saturday.";
  expect(await officialFixtureEvidence("Will Manchester City FC win on 2026-12-26?", fixture, [schedule]))
    .toEqual([expect.objectContaining({ publisher: "Premier League", fixtureKickoff: "2026-12-26T20:00:00Z" })]);
  expect(await officialFixtureEvidence("Will Manchester City FC win on 2026-12-27?", fixture, [schedule])).toEqual([]);
  const reversed = fixture.replace("Newcastle United FC and Manchester City FC", "Manchester City FC and Newcastle United FC");
  expect(await officialFixtureEvidence("Will Manchester City FC win on 2026-12-26?", reversed, [schedule])).toEqual([]);
  const january = fixture.replace("Newcastle United FC and Manchester City FC", "Manchester United FC and Newcastle United FC");
  expect(await officialFixtureEvidence("Will Manchester United FC win on 2027-01-07?", january, [schedule]))
    .toEqual([expect.objectContaining({ fixtureKickoff: "2027-01-07T20:00:00Z" })]);
});


it("keeps Brighton's full name consistent between market rules and official sources", () => {
  expect(fixtureTeams("In the upcoming Premier League match between Fulham FC and Brighton & Hove Albion FC, originally scheduled for Saturday."))
    .toEqual(["Fulham", "Brighton and Hove Albion"]);
});
