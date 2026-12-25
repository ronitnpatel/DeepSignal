import { type CheerioAPI } from "cheerio";
import { clean, easternInstant, englishMonths, sourceHtml, type SourceResult } from "./primary-source.ts";

const root = "https://www.bea.gov";
const gdp = root + "/data/gdp/gross-domestic-product";
const editionPattern = /\b(advance|second|third) estimate\b/i;
function quarter(text: string) {
  const short = text.match(/\bQ([1-4])(?:\s+of)?\s+(20\d{2})\b/i);
  const long = text.match(/\b([1-4])(?:st|nd|rd|th) Quarter(?: and Year)?\s+(20\d{2})\b/i);
  const match = short ?? long;
  return match ? { number: Number(match[1]), year: Number(match[2]) } : null;
}
export function beaTarget(question: string, rules: string) {
  if (!/\bGDP\b/i.test(question) || !/\b(?:bea\.gov|Bureau of Economic Analysis)\b/i.test(rules)) return null;
  return { period: quarter(question) ?? quarter(rules), edition: rules.match(editionPattern)?.[1].toLowerCase() };
}

export function beaSchedule($: CheerioAPI, period: NonNullable<ReturnType<typeof quarter>>, edition: string) {
  return $("tr").toArray().map(row => $(row).children("td").toArray().map(cell => clean($(cell).text())))
    .find(([, ,title]) => {
      const parsed = title && quarter(title);
      return parsed && parsed.number === period.number && parsed.year === period.year &&
        /^GDP\b/i.test(title) && title.match(editionPattern)?.[1].toLowerCase() === edition;
    });
}

export async function beaEvidence(target: NonNullable<ReturnType<typeof beaTarget>>, now = new Date()): Promise<SourceResult> {
  const { period, edition } = target;
  const sources: SourceResult["sources"] = [];
  const warnings: string[] = [];
  if (!period || !edition) return { sources, warnings: ["The exact BEA GDP quarter and estimate could not be identified from the rules."] };
  const calendar = root + "/news/schedule";
  const [schedules, recent] = await Promise.all([
    Promise.allSettled([calendar, calendar + "/next-year"].map(async url => ({
      url, entry: beaSchedule(await sourceHtml(url), period, edition),
    }))),
    sourceHtml(gdp).catch(() => null),
  ]);
  const retrievedAt = now.toISOString();
  const next = schedules.find(result => result.status === "fulfilled" && result.value.entry);
  if (next?.status === "fulfilled" && next.value.entry) {
    const [date, , title] = next.value.entry;
    const search = date.match(/^([A-Za-z]+) (\d{1,2})/);
    const month = search ? englishMonths.indexOf(search[1]) : -1;
    const year = month >= 0 && month + 1 <= period.number * 3 ? period.year + 1 : period.year;
    sources.push({ kind: "official economic calendar", publisher: "U.S. Bureau of Economic Analysis",
      url: next.value.url, title: "BEA schedule · " + title, retrievedAt, publishedAt: null,
      excerpt: "Scheduled release: " + date + (month >= 0 ? " in " + year : "") +
        " Eastern Time. The calendar entry establishes timing only." });
  } else warnings.push("The BEA schedule did not verify the exact GDP release edition.");
  if (recent) {
    const links = recent("a[href]").toArray().map(link => ({ title: clean(recent(link).text()), path: recent(link).attr("href") ?? "" }));
    const verified = links.find(({ title, path }) => {
      const previous = quarter(title);
      return /^\/news\/20\d{2}\/gdp-[a-z0-9-]+$/.test(path) && /^GDP\b/i.test(title) && previous &&
        previous.year * 4 + previous.number < period.year * 4 + period.number;
    });
    if (verified) {
      try {
        const url = root + verified.path;
        const $ = await sourceHtml(url);
        const body = $("#home").first();
        const title = clean(body.find("h1").first().text() || $("h1").last().text());
        const previous = quarter(verified.title);
        const actual = quarter(title);
        const header = clean(body.text()).slice(0, 900);
        const time = header.match(/embargoed until release at (\d{1,2}):(\d{2})\s*(a\.m\.|p\.m\.)/i);
        const datePattern = new RegExp("\\b(" + englishMonths.join("|") + ") (\\d{1,2}), (20\\d{2})\\b");
        const stamp = header.match(datePattern);
        const published = stamp && time ? easternInstant(Number(stamp[3]), englishMonths.indexOf(stamp[1]) + 1,
          Number(stamp[2]), Number(time[1]) % 12 + (/^p/i.test(time[3]) ? 12 : 0), Number(time[2])) : NaN;
        const excerpt = body.find(".release-body p").toArray().map(node => clean($(node).text())).find(line =>
          /real gross domestic product \(GDP\).{0,160}(?:annual rate|percent)/i.test(line));
        if (actual && previous && actual.year === previous.year && actual.number === previous.number &&
            published <= now.getTime() && excerpt) {
          sources.push({kind:"official economic release",publisher:"U.S. Bureau of Economic Analysis",url,title:"Prior BEA release · " + title,
            publishedAt:new Date(published).toISOString(),retrievedAt,excerpt:"Prior published GDP estimate for context. " + excerpt.slice(0,1200)});
        }
      } catch { /* A schedule remains useful if the previous release is unavailable. */ }
    }
  }
  if (!sources.some(item => item.kind === "official economic release")) warnings.push("No dated prior-quarter BEA release was verified.");
  return {sources,warnings};
}
