import type { CheerioAPI } from "cheerio";
import type { Evidence } from "./evidence.ts";
import { clean, dateLabel, mentions, officialHtml, type Matchup } from "./league-matchup.ts";

const nflHosts: Record<string, string> = {
  ari: "azcardinals", atl: "atlantafalcons", bal: "baltimoreravens", buf: "buffalobills",
  car: "panthers", chi: "chicagobears", cin: "bengals", cle: "clevelandbrowns",
  dal: "dallascowboys", den: "denverbroncos", det: "detroitlions", gb: "packers",
  hou: "houstontexans", ind: "colts", jac: "jaguars", jax: "jaguars", kc: "chiefs",
  lac: "chargers", lar: "therams", lv: "raiders", mia: "miamidolphins", min: "vikings",
  ne: "patriots", no: "neworleanssaints", nyg: "giants", nyj: "newyorkjets", phi: "philadelphiaeagles",
  pit: "steelers", sea: "seahawks", sf: "49ers", tb: "buccaneers", ten: "tennesseetitans",
  was: "commanders", wsh: "commanders",
};

const nbaTeamPaths: Record<string, string> = { "76ers": "sixers", "trail blazers": "blazers" };

function teamNewsUrls(matchup: Matchup) {
  if (matchup.league === "nfl") return matchup.codes.flatMap(code => {
    const host = nflHosts[code];
    return host ? [new URL("https://www." + host + ".com/news/")] : [];
  });
  return matchup.teams.flatMap(team => {
    const label = team.toLowerCase();
    const path = nbaTeamPaths[label] ?? label;
    return /^[a-z]+$/.test(path) ? [new URL("https://www.nba.com/" + path + "/news")] : [];
  });
}

function parseObject(value: string) {
  try { return JSON.parse(value); } catch { return undefined; }
}

function articleCandidates($: CheerioAPI) {
  const links = $("main a[href]").toArray().map(anchor => $(anchor).attr("href") ?? "");
  const nodes = parseObject($("#__NEXT_DATA__").text())?.props?.pageProps?.pageObject?.contentExpanded;
  if (Array.isArray(nodes)) {
    for (const section of nodes) {
      if (Array.isArray(section?.posts)) for (const post of section.posts) {
        if (typeof post?.permalink === "string") links.push(post.permalink);
      }
    }
  }
  return links;
}

function dateInText(value: string, date: string) {
  const [year, month, day] = date.split("-");
  return value.includes(date) || value.includes(year + month + day) ||
    value.includes(month + "-" + day + "-" + year) ||
    value.includes(Number(month) + "/" + Number(day) + "/" + year) ||
    mentions(value, dateLabel(date));
}

function selectArticles($: CheerioAPI, index: URL, matchup: Matchup, week?: number) {
  const articles = new Map<string, URL>();
  const path = index.pathname.replace(/\/$/, "") + "/";
  for (const raw of articleCandidates($)) {
    const url = URL.parse(raw, index);
    if (!url || url.origin !== index.origin || url.username || url.password || !url.pathname.startsWith(path)) continue;
    const slug = url.pathname.slice(path.length);
    if (!/^[a-z0-9-]+\/?$/.test(slug) || !/injur|preview|practice|inactives|team-news/.test(slug) ||
      !matchup.teams.every(team => mentions(slug, team))) continue;
    url.search = "";
    url.hash = "";
    articles.set(url.href, url);
  }
  const ranked = [...articles.values()].sort((left, right) => rank(right) - rank(left));
  function rank(url: URL) {
    return (dateInText(url.pathname, matchup.date) || (week && mentions(url.pathname, "week " + week)) ? 4 : 0)
      + (/injur/.test(url.pathname) ? 2 : 0);
  }
  return ranked.slice(0, 2);
}

function extractArticle($: CheerioAPI, url: URL, matchup: Matchup, now: Date, week?: number): Omit<Evidence, "id"> | null {
  const title = clean($("h1").first().text());
  if (!title || !matchup.teams.every(team => mentions(title + " " + url.pathname, team))) return null;
  const schema = $("script[type='application/ld+json']").toArray().map(node => parseObject($(node).text()))
    .find(entry => typeof entry?.datePublished === "string");
  const publication = [
    $('meta[property="article:published_time"]').attr("content"), schema?.datePublished,
    $("time[datetime]").first().attr("datetime"),
    ...$("script").toArray().map(node => $(node).text().match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1]),
  ].find(value => typeof value === "string" && /(?:Z|[+-]\d{2}:?\d{2})$/.test(value));
  const published = publication ? Date.parse(publication) : NaN;
  if (!Number.isFinite(published) || published > now.getTime() || published >= Date.parse(matchup.kickoff) ||
     now.getTime() - published > 7 * 24 * 3_600_000) return null;
  const body = matchup.league === "nfl" ? $(".nfl-c-article__body").first() : $('[class*="ArticleContent_articleContent"]').first();
  if (!body.length) return null;
  body.find(".tile-article-link-wrapper").remove();
  body.find("br").replaceWith("\n");
  const paragraphs = body.find("p,li").toArray()
    .map(node => $(node).text().split("\n").map(clean).filter(Boolean).join(" | ")).filter(Boolean);
  const tableUpdates: string[] = [];
  let reportTeam: string | undefined;
  for (const node of body.find("h2,h3,h4,p,.nfl-c-body-part--table").toArray()) {
    const part = $(node);
    if (!part.hasClass("nfl-c-body-part--table")) {
      const title = clean(part.text());
      const named = matchup.teams.filter(team => mentions(title, team));
      if (named.length === 1 && /^.{1,65}\binjury report:?$/i.test(title)) reportTeam = named[0];
      continue;
    }
    if (!reportTeam) continue;
    const [columns = [], ...entries] = part.find("tr").toArray()
      .map(row => $(row).find("th,td").toArray().map(cell => clean($(cell).text())));
    const player = columns.findIndex(label => /^player$/i.test(label));
    if (player < 0) continue;
    const statuses = entries.filter(entry => entry[player]).slice(0, 10).map(row =>
      [row[player], ...columns.flatMap((column, index) => /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|game status)$/i.test(column) && row[index]
       ? [column + ": " + row[index]] : [])].join(" · "));
    if (statuses.length) tableUpdates.push(reportTeam + ": " + statuses.join(" | "));
    reportTeam = undefined;
  }
  const fixtureText = [url.pathname, title, ...paragraphs.slice(0, 8)].join(" ");
  if (!dateInText(fixtureText, matchup.date) &&
      !(week && (mentions(title, "week " + week) || mentions(url.pathname, "week " + week)))) return null;
  const updates = [...new Set(paragraphs)].filter(text => !/^(?:game status legend|out - player will not play)/i.test(text) && (
    /\b(?:status|injur(?:y|ies|ed)|inactives?|questionable|doubtful|ruled out|listed as|practice|participation|availability|rest|illness)\b/i.test(text)
    || /(?:OUT|AVAILABLE|QUESTIONABLE|DOUBTFUL)\s*\(/.test(text))).slice(0, 6);
  if (!updates.length && !tableUpdates.length) return null;
  return {
    title, publisher: (matchup.teams.find(team => mentions(url.hostname + url.pathname.split("/news", 1)[0], team)) ??
      matchup.league.toUpperCase()) + " official team news",
    url: url.href, publishedAt: new Date(published).toISOString(), retrievedAt: now.toISOString(),
    excerpt: [...tableUpdates, ...updates].join("\n").slice(0, 2300), kind: "official team news",
  };
}

export async function leagueTeamNews(matchup: Matchup, now: Date, week?: number) {
  const result = await Promise.allSettled(teamNewsUrls(matchup).map(async index => {
    const candidates = selectArticles(await officialHtml(index), index, matchup, week);
    const results = await Promise.allSettled(candidates.map(async url => extractArticle(await officialHtml(url), url, matchup, now, week)));
    return results.find(item => item.status === "fulfilled" && item.value);
  }));
  return result.flatMap(item => item.status === "fulfilled" && item.value?.status === "fulfilled" && item.value.value
    ? [item.value.value] : []);
}
