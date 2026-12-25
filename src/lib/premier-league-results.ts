import type { PremierLeagueMatch } from "./premier-league-model.ts";

export const premierLeagueResultsUrl = "https://football-data.co.uk/englandm.php";

const aliases: Record<string, string> = {
  "brighton and hove albion": "brighton",
  "b'mouth": "bournemouth",
  "coventry city": "coventry",
  "hull city": "hull",
  "ipswich town": "ipswich",
  "leeds united": "leeds",
  "leicester city": "leicester",
  "manchester city": "man city",
  "manchester united": "man united",
  "man utd": "man united",
  "newcastle united": "newcastle",
  "nottingham forest": "nott'm forest",
  "n forest": "nott'm forest",
  "c palace": "crystal palace",
  "spurs": "tottenham",
  "tottenham hotspur": "tottenham",
  "west ham united": "west ham",
  "wolverhampton wanderers": "wolves",
};

export function premierLeagueTeam(team: string) {
  const normalized = team.toLowerCase().replaceAll("&", " and ").replace(/\s+/g, " ").trim()
    .replace(/^(?:afc|fc)\s+|\s+(?:afc|fc)$/g, "");
  return Object.hasOwn(aliases, normalized) ? aliases[normalized] : normalized;
}

export function parsePremierLeagueResults(csv: string, season: number): PremierLeagueMatch[] {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const columns = header.replace(/^\uFEFF/, "").split(",");
  const indexes = ["Date", "HomeTeam", "AwayTeam", "FTHG", "FTAG"].map((name) => columns.indexOf(name));
  if (columns[0] !== "Div" || indexes.some((index) => index < 0)) throw new Error("Unrecognized Premier League results columns");
  const fixtures = new Set<string>();
  return rows.filter((row) => row.startsWith("E0,")).map((row) => {
    // Only the leading date, club and score fields are used. Later fields can contain quoted commas.
    const cells = row.split(",");
    const [dateText, homeText, awayText, homeGoals, awayGoals] = indexes.map((index) => cells[index]);
    const parts = dateText?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!parts || !homeText || !awayText || !/^\d+$/.test(homeGoals ?? "") || !/^\d+$/.test(awayGoals ?? "")) {
      throw new Error("Invalid Premier League result row");
    }
    const [, day, month, year] = parts;
    const date = [year, month, day].join("-");
    if (date < season + "-07-01" || date >= (season + 1) + "-07-01" ||
      new Date(date).toJSON()?.slice(0, 10) !== date) throw new Error("Invalid Premier League result date");
    const home = premierLeagueTeam(homeText);
    const away = premierLeagueTeam(awayText);
    const key = home + ":" + away;
    if (!home || !away || home === away || fixtures.has(key)) throw new Error("Invalid Premier League fixture");
    fixtures.add(key);
    const goals = [Number(homeGoals), Number(awayGoals)] as const;
    const difference = goals[0] - goals[1];
    return { season, date, home, away, goals, outcome: difference > 0 ? "home" : difference < 0 ? "away" : "draw" };
  });
}

export async function loadPremierLeagueSeasonCsv(season: number) {
  const code = String(season).slice(-2) + String(season + 1).slice(-2);
  const url = "https://football-data.co.uk/mmz4281/" + code + "/E0.csv";
  const request = () => fetch(url, { signal: AbortSignal.timeout(10_000), redirect: "error", cache: "no-store" });
  const response = await request().catch(() => request()).catch((cause: unknown) => {
    throw new Error("Premier League results unavailable for " + season + "/" + (season + 1), { cause });
  });
  if (!response.ok) throw new Error("Premier League results unavailable for " + season + "/" + (season + 1));
  return response.text();
}

export async function loadPremierLeagueResults(latestSeason = 2025) {
  const results: PremierLeagueMatch[] = [];
  for (let season = 2021; season <= latestSeason; season++) {
    const matches = parsePremierLeagueResults(await loadPremierLeagueSeasonCsv(season), season);
    if ((season <= 2025 && matches.length !== 380) || matches.length > 380 || !matches.length) {
      throw new Error("Unexpected Premier League results count for " + season + "/" + (season + 1));
    }
    results.push(...matches);
  }
  return results;
}
