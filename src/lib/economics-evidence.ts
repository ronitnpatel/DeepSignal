import { load, type CheerioAPI } from "cheerio";
import { publicMarketDataConfigured, readPublicMarketData } from "./public-market-data.ts";
import type { Evidence } from "./evidence.ts";

type Source = Omit<Evidence, "id">;
type Period = { year: number; month: number; name: string };
type Target = { series: "fed" | "cpi" | "ppi" | "empsit"; period: Period | null };
const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = months.join("|");
const fullPeriod = new RegExp("\\b(" + monthName + ")\\s+(20\\d{2})\\b", "gi");
const namedReference = new RegExp(
  "\\b(?:period ending(?: in)?|report for|for the month of|reference month of)\\s+(" + monthName + ")\\s+(20\\d{2})\\b",
  "i",
);
const bls = "https://www.bls.gov";
const fed = "https://www.federalreserve.gov";
const fomcCalendar = fed + "/monetarypolicy/fomccalendars.htm";
const blsPrograms = {
  cpi: { name: "Consumer Price Index", heading: /^CONSUMER PRICE INDEX\s*[-–—]\s*/i },
  ppi: { name: "Producer Price Index", heading: /^PRODUCER PRICE INDEX(?:ES)?\s*[-–—]\s*/i },
  empsit: { name: "Employment Situation", heading: /^(?:THE\s+)?EMPLOYMENT SITUATION\s*[-–—]\s*/i },
};
const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const pad = (value: number) => String(value).padStart(2, "0");

function monthNumber(word: string) {
  return months.findIndex(name => name.toLowerCase().startsWith(word.toLowerCase())) + 1;
}

function periodFrom(month: string, year: string): Period {
  return { year: Number(year), month: monthNumber(month), name: months[monthNumber(month) - 1] + " " + year };
}

function exactPeriod(text: string) {
  const periods = [...text.matchAll(fullPeriod)].map(([, month, year]) => periodFrom(month, year));
  return periods.length && periods.every(period => period.name === periods[0].name) ? periods[0] : null;
}

export function economicsTarget(question: string, rules: string): Target | null {
  if (/\b(?:Fed|FOMC|Federal Reserve)\b/i.test(question) && /\b(?:interest rate|rates|federal funds|meeting|rate (?:cut|hike))\b/i.test(question)) {
    return { series: "fed", period: exactPeriod(question) };
  }
  if (!/\bBureau of Labor Statistics\b|\b(?:[a-z]+\.)?bls\.gov\b/i.test(rules)) return null;
  const reference = rules.match(namedReference);
  const period = reference ? periodFrom(reference[1], reference[2]) : exactPeriod(question);
  if (/\b(?:PPI|producer price index)\b/i.test(question)) return { series: "ppi", period };
  if (/\b(?:core CPI|CPI|consumer price index|inflation)\b/i.test(question) &&
      /\b(?:CPI|consumer price index)\b/i.test(question + " " + rules)) return { series: "cpi", period };
  if (/\b(?:unemployment|nonfarm payrolls?|jobs report|employment situation)\b/i.test(question) &&
      /\b(?:national|U-3|nonfarm payroll|employment situation)\b/i.test(question + " " + rules)) return { series: "empsit", period };
  return null;
}

const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function easternRelease(date: string, time: string) {
  const clock = time.match(/(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)/i);
  if (!clock || Number(clock[1]) < 1 || Number(clock[1]) > 12 || Number(clock[2]) > 59) return null;
  const hour = pad(Number(clock[1]) % 12 + (/^p/i.test(clock[3]) ? 12 : 0));
  const wall = date + "T" + hour + ":" + clock[2];
  const naive = Date.parse(wall + ":00Z");
  if (!Number.isFinite(naive)) return null;
  for (const offset of [4, 5]) {
    const instant = new Date(naive + offset * 3_600_000);
    const parts = Object.fromEntries(eastern.formatToParts(instant).map(part => [part.type, part.value]));
    if (parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute === wall) return instant.toISOString();
  }
  return null;
}

function dated(text: string) {
  const pattern = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(20\d{2})\b/;
  const match = text.match(pattern);
  if (!match) return null;
  const month = monthNumber(match[1]);
  if (month < 1 || Number(match[2]) < 1 || Number(match[2]) > 31) return null;
  const iso = match[3] + "-" + pad(month) + "-" + pad(Number(match[2]));
  const instant = Date.parse(iso);
  return Number.isFinite(instant) && new Date(instant).toISOString().startsWith(iso) ? iso : null;
}

type CachedDocument = { html: string; retrievedAt: string };

async function cachedBlsDocuments(now: Date) {
  if (!publicMarketDataConfigured()) return {};
  const documents = await readPublicMarketData<Record<string, CachedDocument>>("bls_source_cache", "sources").catch(() => ({}));
  return Object.fromEntries(Object.entries(documents).filter(([, item]) =>
    typeof item?.html === "string" && Date.parse(item.retrievedAt) <= now.getTime() &&
    now.getTime() - Date.parse(item.retrievedAt) < 7 * 24 * 3_600_000));
}

async function officialPage(url: string) {
  const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) throw new Error("Official release page unavailable");
  return load(await response.text());
}

export function fomcMeetings($: CheerioAPI) {
  return $("#article .panel").toArray().flatMap(panel => {
    const year = $(panel).children(".panel-heading").text().match(/\b(20\d{2}) FOMC Meetings\b/)?.[1];
    if (!year) return [];
    return $(panel).find(".fomc-meeting").toArray().flatMap(row => {
      const entry = $(row);
      const month = clean(entry.find(".fomc-meeting__month").text());
      if (!months.includes(month)) return [];
      const days = clean(entry.find(".fomc-meeting__date").text()).match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*[*†]?$/);
      if (!days) return [];
      const period = periodFrom(month, year);
      const endDate = year + "-" + pad(period.month) + "-" + pad(Number(days[2] ?? days[1]));
      const path = "/newsevents/pressreleases/monetary" + endDate.replaceAll("-", "") + "a.htm";
      const statement = entry.find("a[href]").toArray().some(link => $(link).attr("href") === path) ? fed + path : null;
      return [{ period, endDate, days: days[2] ? days[1] + "–" + days[2] : days[1], statement }];
    });
  });
}

export function blsReleaseDates($: CheerioAPI) {
  return $("#bodytext .release-list tr").toArray().flatMap(row => {
    const [reference, date, time] = $(row).children("td").toArray().map(cell => clean($(cell).text()));
    if (!reference || !date || !time) return [];
    const period = exactPeriod(reference);
    const releaseDate = dated(date);
    if (!period || !releaseDate) return [];
    const timestamp = easternRelease(releaseDate, time);
    return timestamp ? [{ period, date, time, releaseDate, timestamp }] : [];
  });
}

export function blsReleaseExcerpt($: CheerioAPI, series: keyof typeof blsPrograms, period: Period, publishedAt: string, now: Date) {
  const raw = $("#bodytext pre").first().text();
  const lines = raw.split(/\r?\n/);
  const heading = lines.findIndex(line => blsPrograms[series].heading.test(clean(line)));
  const reference = heading >= 0 && exactPeriod(clean(lines[heading]));
  if (!reference || reference.name !== period.name || Date.parse(publishedAt) > now.getTime()) return null;
  const date = dated(lines.slice(0, heading).join(" "));
  const time = lines.slice(0, heading).join(" ").match(/\b\d{1,2}:\d{2}\s*(?:a\.m\.|p\.m\.)/i)?.[0];
  if (!date || !time || easternRelease(date, time) !== publishedAt) return null;
  const sections = lines.slice(heading + 1).join("\n").trim().split(/\n\s*\n/).map(clean).filter(Boolean);
  const selected = series === "empsit" ? sections.slice(0, 1) : sections.slice(0, 5)
    .filter(text => /percent|final demand|food and energy|seasonal/i.test(text)).slice(0, 4);
  return selected.length ? selected.join("\n").slice(0, 1700) : null;
}

async function previousFedStatement(url: string, date: string, now: Date): Promise<Source | null> {
  const $ = await officialPage(url);
  const paragraphs = $("#article p").toArray().map(p => clean($(p).text()));
  const publishedDate = dated(paragraphs[0] ?? "");
  const publishedAt = publishedDate && easternRelease(publishedDate, paragraphs[1] ?? "");
  if (!publishedAt || publishedDate !== date || Date.parse(publishedAt) > now.getTime()) return null;
  const excerpt = paragraphs.find(line => /target range for the federal funds rate/i.test(line) &&
    /\b(?:decided|maintain|raise|lower|increase|reduce)\b/i.test(line));
  return excerpt ? { title: "Prior FOMC statement · " + paragraphs[0], kind: "official economic release",
    publisher: "Federal Reserve", url, publishedAt, retrievedAt: now.toISOString(),
    excerpt: "Prior decision for context. " + excerpt.slice(0, 1200) } : null;
}

export async function officialEconomicsEvidence(target: Target, now = new Date()) {
  const sources: Source[] = [];
  const warnings: string[] = [];
  const period = target.period;
  if (!period) return { sources, warnings: ["The market rules did not identify a single supported meeting or reference month and year."] };
  const retrievedAt = now.toISOString();
  if (target.series === "fed") {
    try {
      const meetings = fomcMeetings(await officialPage(fomcCalendar));
      const targetMeeting = meetings.find(entry => entry.period.name === period.name);
      if (targetMeeting) {
        sources.push({ title: "FOMC meeting calendar · " + period.name, publisher: "Federal Reserve",
          url: fomcCalendar, kind: "official economic calendar", retrievedAt, publishedAt: null,
          excerpt: "The Federal Reserve calendar lists the " + period.name + " FOMC meeting for " +
            period.name.split(" ")[0] + " " + targetMeeting.days + ", " + period.year + ". This calendar entry confirms scheduling only." });
      } else warnings.push("No matching FOMC meeting was verified in the official calendar.");
      const earlier = meetings.filter(item => item.statement && item.endDate < (targetMeeting?.endDate ?? period.year + "-" + pad(period.month) + "-01"))
        .sort((a, b) => b.endDate.localeCompare(a.endDate)).filter(item => Date.parse(item.endDate + "T00:00:00Z") < now.getTime())[0];
      const statement = earlier?.statement && await previousFedStatement(earlier.statement, earlier.endDate, now).catch(() => null);
      if (statement) sources.push(statement);
      else warnings.push("No published prior FOMC statement was verified.");
    } catch { warnings.push("The Federal Reserve meeting calendar could not be retrieved."); }
    return { sources, warnings };
  }

  const series = target.series;
  const program = blsPrograms[series];
  const calendar = bls + "/schedule/news_release/" + target.series + ".htm";
  try {
    const cache = await cachedBlsDocuments(now);
    const cachedCalendar = cache[series + "-calendar"];
    const dates = blsReleaseDates(cachedCalendar ? load(cachedCalendar.html) : await officialPage(calendar));
    const release = dates.find(entry => entry.period.name === period.name);
    if (release) {
      sources.push({ title: program.name + " release calendar · " + period.name, publisher: "U.S. Bureau of Labor Statistics",
        url: calendar, kind: "official economic calendar", retrievedAt: cachedCalendar?.retrievedAt ?? retrievedAt, publishedAt: null,
        excerpt: "Reference period: " + period.name + ". Scheduled release: " + release.date + " at " + release.time +
          " Eastern Time. This calendar entry contains no observation for the reference period." });
    } else warnings.push("The BLS calendar did not confirm a release date for " + period.name + ".");
    const earlier = dates.filter(item => (item.period.year * 12 + item.period.month) < (period.year * 12 + period.month) &&
      Date.parse(item.timestamp) <= now.getTime()).sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];
    if (earlier) {
      const [year, month, day] = earlier.releaseDate.split("-");
      const url = bls + "/news.release/archives/" + target.series + "_" + month + day + year + ".htm";
      const cachedRelease = cache[series + "-release"];
      const cachedExcerpt = cachedRelease && blsReleaseExcerpt(load(cachedRelease.html), series, earlier.period, earlier.timestamp, now);
      const excerpt = cachedExcerpt || await officialPage(url).then(page => blsReleaseExcerpt(page, series,
        earlier.period, earlier.timestamp, now)).catch(() => null);
      if (excerpt) sources.push({ title: "Prior " + program.name + " release · " + earlier.period.name,
        publisher: "U.S. Bureau of Labor Statistics", url, kind: "official economic release", publishedAt: earlier.timestamp,
        retrievedAt: cachedExcerpt ? cachedRelease.retrievedAt : retrievedAt, excerpt: "Previously published reference period: " + earlier.period.name + ".\n" + excerpt });
    }
    if (!sources.some(source => source.kind === "official economic release")) warnings.push("No prior BLS release with a verified reference month and publication time was available.");
  } catch { warnings.push("The BLS release calendar could not be retrieved."); }
  return { sources, warnings };
}
