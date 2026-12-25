import { load } from "cheerio";
import { expect, it } from "vitest";
import { nbaInjuryRows, nbaPdfLinks, nflInjuries } from "./league-injuries";
import type { Matchup } from "./league-matchup";

const matchup: Matchup = {
  league: "nba", codes: ["okc","nop"], teams: ["Thunder", "Pelicans"],
  date: "2026-12-23", kickoff: "2026-12-24T01:00:00Z",
};

it("uses only an NBA bulletin that was already published and came from an official PDF host", () => {
  const $ = load(`
    <a href="https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-12-23_03_15PM.pdf">First</a>
    <a href="https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-12-23_03_30PM.pdf">Future</a>
    <a href="https://example.com/referee/injury/Injury-Report_2026-12-23_03_20PM.pdf">Wrong host</a>
  `);
  expect(nbaPdfLinks($, new Date("2026-12-23T20:21:00Z")).map(x => x.publishedAt)).toEqual(["2026-12-23T20:15:00.000Z"]);
});

it("pairs NBA player statuses and missing submissions with the correct fixture date and team", () => {
  const row = (y: number, ...items: [number, string][]) => items.map(([x,str]) => ({ x,y,str }));
  const pages = [[
    ...row(450,[24,"12/23/2026"],[200,"DET@ATL"],[265,"Detroit Pistons"],[425,"Someone, Else"],[586,"Out"]),
    ...row(410,[200,"OKC@NOP"],[265,"Oklahoma City Thunder"],[667,"NOT YET SUBMITTED"]),
    ...row(390,[265,"New Orleans Pelicans"],[425,"Player, One"],[586,"Questionable"]),
    ...row(370,[24,"12/24/2026"],[200,"OKC@NOP"],[265,"Oklahoma City Thunder"],[425,"Wrong, Day"],[586,"Out"]),
  ]];
  expect(nbaInjuryRows(pages,matchup)).toEqual(["Thunder: Not yet submitted", "Pelicans: Player, One · Questionable"]);
});

it("separates the NFL practice category from the game status and excludes a different game date", () => {
  const matchupNfl = { ...matchup, league: "nfl" as const, teams: ["Bears","Packers"] };
  const game = `<div class="nfl-o-injury-report__unit">
    <div class="nfl-c-matchup-strip">CHI Bears GB Packers</div>
    <div class="nfl-t-stats__title">Bears</div>
    <div><table><tbody><tr><td>Player One</td><td>WR</td><td>Knee</td><td>Limited Participation in Practice</td><td>Questionable</td></tr></tbody></table></div>
    <div class="nfl-t-stats__title">Packers</div><div>No Injuries Reported</div></div>`;
  const $ = load("<h1>2026 NFL Injury Report</h1><h2>Injuries - WEEK 16</h2><h2>WEDNESDAY, DECEMBER 23RD</h2>" + game);
  expect(nflInjuries($,matchupNfl,new Date()).source?.excerpt).toContain("Practice: Limited Participation in Practice · Game status: Questionable");
  expect(nflInjuries($,{ ...matchupNfl,date: "2026-12-24" },new Date()).source).toBeUndefined();
});
