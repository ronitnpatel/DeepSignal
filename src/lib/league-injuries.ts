import type { CheerioAPI } from "cheerio";
import type { Evidence } from "./evidence.ts";
import { clean, dateLabel, mentions, officialHtml, officialPdf, type Matchup } from "./league-matchup.ts";

type Source = Omit<Evidence, "id">;
export const nflInjuriesUrl = new URL("https://www.nfl.com/injuries/");
const nbaIndex = new URL("https://www.nba.com/players/injury-report");

export function nflInjuries($: CheerioAPI, matchup: Matchup, now: Date): { source?: Source; week?: number } {
  const season = $("h1").first().text().match(/\b(\d{4})\b/)?.[1];
  const year = Number(matchup.date.slice(0, 4));
  if (!season || (Number(season) !== year && !(Number(matchup.date.slice(5, 7)) <= 2 && Number(season) === year - 1))) return {};
  const week = Number($("h2").toArray().map(heading => $(heading).text().match(/\bWEEK\s+(\d+)\b/i)?.[1]).find(Boolean)) || undefined;
  const day = dateLabel(matchup.date);
  const game = $(".nfl-o-injury-report__unit").filter((_, unit) => {
    const card = $(unit);
    const date = clean(card.prevAll("h2").first().text()).replace(/(\d)(?:st|nd|rd|th)\b/ig, "$1");
    const teams = card.find(".nfl-c-matchup-strip").text();
    return mentions(date, day) && matchup.teams.every(team => mentions(teams, team));
  }).first();
  if (!game.length) return {};
  const lines = matchup.teams.map(team => {
    const heading = game.children(".nfl-t-stats__title").filter((_, el) => mentions($(el).text(), team)).first();
    const section = heading.next();
    const statuses = section.find("tbody tr").toArray().map(row => $(row).find("td").toArray().map(cell => clean($(cell).text())));
    const playerUpdates = statuses.filter(([player, , injury, practice, availability]) =>
      player && (availability || injury || /limited|did not/i.test(practice ?? ""))).slice(0, 12).map(([player, position, injury, practice, availability]) =>
      [player, position, injury, practice ? "Practice: " + practice : "", availability ? "Game status: " + availability : ""].filter(Boolean).join(" · "));
    return team + ": " + (playerUpdates.length ? playerUpdates.join(" | ") :
      /no injuries reported/i.test(section.text()) ? "The NFL page says no injuries reported." : "No qualifying player updates shown.");
  });
  return { week, source: {
    title: matchup.teams.join(" vs. ") + " injury report" + (week ? " · Week " + week : ""),
    publisher: "NFL", url: nflInjuriesUrl.href, kind: "official injury report", publishedAt: null,
    retrievedAt: now.toISOString(), excerpt: lines.join("\n").slice(0, 3700),
  } };
}

const easternParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
  minute: "2-digit", hourCycle: "h23",
});

export function nbaPdfLinks($: CheerioAPI, now: Date) {
  const found = new Map<string, { url: URL; publishedAt: string }>();
  $("a[href]").each((_, node) => {
    const url = URL.parse($(node).attr("href") ?? "", nbaIndex);
    if (!url || !["https://ak-static.cms.nba.com", "https://official.nba.com"].includes(url.origin) ||
      url.username || url.password || url.search || url.hash) return;
    const match = url.pathname.match(/^\/referee\/injury\/Injury-Report_(\d{4}-\d{2}-\d{2})_(\d{2})_(\d{2})(AM|PM)\.pdf$/i);
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12 || Number(match[3]) > 59) return;
    const hour = Number(match[2]) % 12 + (match[4].toUpperCase() === "PM" ? 12 : 0);
    const utc = Date.parse(match[1] + "T" + String(hour).padStart(2, "0") + ":" + match[3] + ":00Z");
    for (const hours of [4, 5]) {
      const moment = new Date(utc + hours * 3_600_000);
      if (!Number.isFinite(moment.getTime()) || moment > now || now.getTime() - moment.getTime() > 36 * 3_600_000) continue;
      const parts = Object.fromEntries(easternParts.formatToParts(moment).map(part => [part.type, part.value]));
      if (parts.year + "-" + parts.month + "-" + parts.day !== match[1] || Number(parts.hour) !== hour || parts.minute !== match[3]) continue;
      found.set(moment.toISOString(), { url, publishedAt: moment.toISOString() });
    }
  });
  return [...found.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

type PdfText = { str: string; x: number; y: number };
const nbaAliases: Record<string, string> = {
  gs: "GSW", gsw: "GSW", no: "NOP", nop: "NOP", ny: "NYK", nyk: "NYK", sa: "SAS", sas: "SAS",
  wsh: "WAS", pho: "PHX", brk: "BKN", bk: "BKN", utah: "UTA",
};
const nbaCode = (code: string) => nbaAliases[code] ?? code.toUpperCase();

export function nbaInjuryRows(pages: PdfText[][], matchup: Matchup) {
  const expected = matchup.codes.map(nbaCode).sort().join("@");
  const date = matchup.date.slice(5, 7) + "/" + matchup.date.slice(8, 10) + "/" + matchup.date.slice(0, 4);
  const statusRows = new Map<string, Set<string>>();
  let gameDate = "";
  let currentTeam = "";
  let matched = false;
  for (const page of pages) {
    const lines = new Map<number, PdfText[]>();
    for (const item of page) {
      if (!item.str.trim()) continue;
      const line = Math.round(item.y);
      const cells = lines.get(line) ?? [];
      cells.push(item);
      lines.set(line, cells);
    }
    for (const [line, tokens] of [...lines].sort(([a], [b]) => b - a)) {
      if (line < 65 || line > 525) continue;
      tokens.sort((a, b) => a.x - b.x);
      const column = (start: number, end: number) => clean(tokens.filter(token => token.x >= start && token.x < end).map(token => token.str).join(" "));
      const dateCell = column(20, 150).match(/\b(\d{2}\/\d{2}\/\d{4})\b/)?.[1];
      if (dateCell) gameDate = dateCell;
      const fixture = column(194, 260).replaceAll(" ", "");
      if (/^[A-Z]{2,3}@[A-Z]{2,3}$/.test(fixture)) {
        matched = gameDate === date && fixture.split("@").sort().join("@") === expected;
        currentTeam = "";
      }
      if (!matched) continue;
      const team = column(260, 420);
      if (team) currentTeam = matchup.teams.find(name => mentions(team, name)) ?? "";
      if (!currentTeam) continue;
      const player = column(420, 580);
      const status = column(580, 650);
      const note = column(650, Infinity);
      const rows = statusRows.get(currentTeam) ?? new Set<string>();
      if (/\bnot yet submitted\b/i.test(note)) rows.add("Not yet submitted");
      if (/\bno injuries to report\b/i.test(note)) rows.add("No injuries reported in this edition");
      if (player && /^(?:out|available|doubtful|questionable|probable)$/i.test(status)) {
        rows.add(player + " · " + status);
      }
      if (rows.size) statusRows.set(currentTeam, rows);
    }
  }
  return matchup.teams.flatMap(team => {
    const values = statusRows.get(team);
    return values ? [team + ": " + [...values].slice(0, 12).join(" | ")] : [];
  });
}

export async function nbaInjuries(matchup: Matchup, now: Date): Promise<Source | undefined> {
  const report = nbaPdfLinks(await officialHtml(nbaIndex), now)[0];
  if (!report) return;
  const { extractTextItems, getDocumentProxy } = await import("unpdf");
  const document = await getDocumentProxy(await officialPdf(report.url));
  try {
    if (document.numPages > 40) return;
    const { items } = await extractTextItems(document);
    const lines = nbaInjuryRows(items, matchup);
    if (!lines.length) return;
    return {
      title: matchup.teams.join(" vs. ") + " injury report", publisher: "NBA", url: report.url.href,
      kind: "official injury report", publishedAt: report.publishedAt, retrievedAt: now.toISOString(), excerpt: lines.join("\n"),
    };
  } finally { await document.loadingTask.destroy(); }
}

export async function retrieveNflInjuries(matchup: Matchup, now: Date) {
  return nflInjuries(await officialHtml(nflInjuriesUrl), matchup, now);
}
