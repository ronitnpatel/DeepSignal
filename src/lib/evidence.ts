import { beaEvidence, beaTarget } from "./bea-evidence.ts";
import { binanceEvidence, binanceTarget } from "./price-evidence.ts";
import { membershipEvidence, membershipTarget, yahooEvidence, yahooTarget } from "./index-evidence.ts";
import { earningsEvidence, earningsTarget } from "./earnings-evidence.ts";
import type { SourceResult } from "./primary-source.ts";
import { economicsTarget, officialEconomicsEvidence } from "./economics-evidence.ts";
import { nbaInjuries, retrieveNflInjuries } from "./league-injuries.ts";
import { marketMatchup } from "./league-matchup.ts";
import { leagueTeamNews } from "./league-team-news.ts";
import type { ProviderMarket } from "./market-provider.ts";
import { fixtureTeams, officialFixtureEvidence, sportsNewsPriority } from "./sports-evidence.ts";

import { readSportsSources } from "./sports-articles.ts";

export type Evidence = {
  id: string; title: string; publisher: string; url: string; fixtureKickoff?: string;
  publishedAt: string | null; retrievedAt: string; excerpt: string; kind: "reference" | "headline" | "official injury report" | "official team news" | "official fixture" | "official economic calendar" | "official economic release" | "official price data" | "official earnings release" | "official index notice" | "sports reporting" | "recent form" | "model data";
};

export function searchTerms(question: string): string {
  const stop = new Set(["will","the","a","an","in","on","at","of","to","by","be","before","this","next","is","for","and","or","above"]);
  return question.replace(/[^a-zA-Z0-9 ]/g, " ").split(/\s+/)
    .filter((w) => w.length > 2 && !stop.has(w.toLowerCase())).slice(0,6).join(" ");
}

const queryContextWords = new Set([
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "dip", "fall", "finish", "hit", "reach", "rise", "trade", "price", "record", "win", "wins", "first", "last",
]);

function mentionsTopic(title: string, topic: string) {
  const words: string[] = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.includes(topic.toLowerCase());
}

export function evidenceQueries(question: string, description: string) {
  const teams = fixtureTeams(description);
  if (teams.length === 2 && teams.every(Boolean)) {
    return { reference: teams.join(" "), news: teams.map((team) => '"' + team + '"').join(" ") };
  }
  const words = searchTerms(question.replace(/\b\d{4}-\d{2}-\d{2}\b/g, "")).split(" ").filter(Boolean);
  const topics = words.filter(word => /[a-z]/i.test(word) && !queryContextWords.has(word.toLowerCase()));
  const terms = topics.length ? topics : words;
  return { reference: terms.slice(0, 4).join(" "), news: terms.slice(0, 3).join(" ") };
}

export async function retrieveEvidence(question: string, description: string, category?: string, sourceUrls: string[] = [], market?: ProviderMarket) {
  if (market) {
    const bea = beaTarget(question, description);
    const crypto = binanceTarget(market);
    const yahoo = yahooTarget(market);
    const equity = membershipTarget(market);
    const earnings = earningsTarget(market);
    let result: SourceResult | undefined;
    if (bea) result = await beaEvidence(bea);
    else if (crypto) result = await binanceEvidence(market, crypto);
    else if (equity) result = await membershipEvidence(equity);
    else if (earnings) result = await earningsEvidence(earnings);
    else if (yahoo) result = await yahooEvidence(market, yahoo);
    if (result) return {
      sources: result.sources.map((source, index) => ({ ...source, id: "S" + (index + 1) })),
      warnings: result.warnings,
    };
  }
  const economics = economicsTarget(question, description);
  if (economics) {
    const { sources, warnings } = await officialEconomicsEvidence(economics);
    return { sources: sources.map((source, index) => ({ ...source, id: "S" + (index + 1) })), warnings };
  }
  const matchup = market && marketMatchup(market);
  if (matchup) {
    const now = new Date();
    const official = matchup.league === "nba"
      ? nbaInjuries(matchup, now).then(source => ({source, week: undefined})).catch(() => ({source: undefined, week: undefined}))
      : retrieveNflInjuries(matchup, now).catch(() => ({source: undefined, week: undefined}));
    const [injuries, news] = await Promise.all([
      official,
      matchup.league === "nfl"
        ? official.then(result => leagueTeamNews(matchup, now, result.week))
        : leagueTeamNews(matchup, now),
    ]);
    const warnings: string[] = [];
    if (!injuries.source) warnings.push("No current official league injury report was verified for this matchup.");
    if (injuries.source?.excerpt.includes("Not yet submitted")) warnings.push("At least one team had not submitted its report in the cited edition.");
    if (!news.length) warnings.push("No recent, dated official team article was verified for this matchup.");
    const reports = injuries.source ? [injuries.source, ...news] : news;
    return { sources: reports.map((source, index) => ({...source, id: "S" + (index + 1)})), warnings };
  }
  const sports = category === "Sports" || fixtureTeams(description).length === 2;
  const query = evidenceQueries(question, description);
  const topic = query.reference.split(" ")[0];
  if (!query.news) return { sources: [], warnings: ["No usable search terms were found."] } as { sources: Evidence[]; warnings: string[] };
  const wiki = new URL("https://en.wikipedia.org/w/api.php");
  wiki.search = new URLSearchParams({ action: "query", generator: "search", gsrsearch: query.reference, gsrlimit: "3",
    prop: "extracts|info", exintro: "1", explaintext: "1", inprop: "url", format: "json" }).toString();
  const news = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
  news.search = new URLSearchParams({ query: `${query.news} sourcelang:english`,
    mode: "ArtList", format: "json", maxrecords: "8", timespan: "7d", sort: "DateDesc" }).toString();
  const retrievedAt = new Date().toISOString();
  const read = async (url: URL) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(12_000), cache: "no-store",
      headers: { "User-Agent": "DeepSignalResearch/0.1" } });
    if (!response.ok) throw new Error("Evidence source unavailable");
    return response.json();
  };
  const [reference, headlines, official, supplied] = await Promise.allSettled([
    read(wiki), read(news), sports ? officialFixtureEvidence(question, description, sourceUrls) : Promise.resolve([]),
    sports ? readSportsSources(question, description, sourceUrls) : Promise.resolve([]),
  ]);
  const primary = official.status === "fulfilled" ? official.value : [];
  const suppliedSources = supplied.status === "fulfilled"
    ? supplied.value.filter((source) => !primary.some((fixture) => fixture.url === source.url)) : [];
  const candidateUrls = headlines.status === "fulfilled" && Array.isArray(headlines.value?.articles)
    ? headlines.value.articles.flatMap((article: { url?: unknown } | null) => typeof article?.url === "string" ? [article.url] : [])
    : [];
  const expanded = sports ? await readSportsSources(question, description,
    candidateUrls.filter((url: string) => ![...primary, ...suppliedSources].some((source) => source.url === url))) : [];
  const evidence: Evidence[] = [...new Map([...primary, ...suppliedSources, ...expanded]
    .map((source) => [source.url, source])).values()].map((source, i) => ({ ...source, id: "S" + (i + 1) }));
  if (reference.status === "fulfilled") {
    const pages = reference.value.query?.pages ?? {};
    for (const page of Object.values(pages) as Array<Record<string, unknown>>) {
      if (typeof page.title === "string" && typeof page.fullurl === "string" && typeof page.extract === "string" && page.extract &&
        (sports || mentionsTopic(page.title, topic))) {
        evidence.push({ id: `S${evidence.length+1}`, title: page.title, publisher: "Wikipedia",
          url: page.fullurl, publishedAt: null, retrievedAt, excerpt: page.extract.slice(0,4000), kind: "reference" });
      }
    }
  }
  if (headlines.status === "fulfilled" && Array.isArray(headlines.value.articles)) {
    const articles: { title?: unknown; url?: unknown; domain?: unknown }[] = headlines.value.articles
      .filter((article: unknown) => article && typeof article === "object");
    if (sports) articles.sort((a, b) =>
      sportsNewsPriority(String(a.url ?? ""), description) - sportsNewsPriority(String(b.url ?? ""), description));
    for (const article of articles) {
      if (typeof article.title !== "string" || typeof article.url !== "string" || !article.url.startsWith("https://")) continue;
      if ((!sports && !mentionsTopic(article.title, topic)) || evidence.some((e) => e.url === article.url)) continue;
      evidence.push({ id: `S${evidence.length+1}`, title: article.title, publisher: String(article.domain ?? "Unknown"),
        url: article.url, publishedAt: null, retrievedAt, excerpt: article.title, kind: "headline" });
    }
  }
  const warnings: string[] = [];
  if (sports && !evidence.some((source) => source.kind === "official fixture")) {
    warnings.push("No dated official fixture page could be verified for this matchup.");
  }
  if (sports && sourceUrls.some((url) => ![...primary, ...suppliedSources].some((source) => source.url === url))) {
    warnings.push("Some supplied sports sources were unavailable or did not match the fixture.");
  }
  if (headlines.status === "rejected") warnings.push("The news search was unavailable.");
  else if (!evidence.some((source) => source.kind === "headline")) warnings.push("The news search returned no usable headlines.");
  if (reference.status === "rejected") warnings.push("The background reference search was unavailable.");
  else if (!evidence.some((source) => source.kind === "reference")) warnings.push("The background search returned no relevant references.");
  return { sources: evidence, warnings };
}
