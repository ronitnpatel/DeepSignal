"use client";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { MarketDashboard } from "@/lib/market-dashboard";
import { MarketSnapshotTable, type MarketSort, type MarketSortKey, type MarketTableRow } from "./market-snapshot-table";

const alphabet = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function Explorer({ source, comparisonHours, emptyMessage }: { source: MarketTableRow[]; comparisonHours?: MarketDashboard["comparisonHours"]; emptyMessage?: string }) {
  const categories = [...new Set(source.map(market => market.category))].sort();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All categories");
  const [sort, setSort] = useState<MarketSort>({ key: "change", direction: "descending" });
  const [probability, setProbability] = useState("Any probability");
  const [volume, setVolume] = useState("Any volume");
  function sortBy(key: MarketSortKey) {
    setSort(current => {
      if (current.key === key) {
        return { key, direction: current.direction === "ascending" ? "descending" : "ascending" };
      }
      return { key, direction: key === "question" || key === "category" ? "ascending" : "descending" };
    });
  }

  const markets = useMemo(() => source.filter((m) =>
    m.question.toLowerCase().includes(search.trim().toLowerCase()) &&
    (category === "All categories" || m.category === category) &&
    (probability === "Any probability" || (probability === "50% or more" ? m.probability >= .5 : m.probability < .5)) &&
    (volume === "Any volume" || (m.volume24h ?? 0) >= 2_000_000)
  ).sort((a, b) => {
    const left = a[sort.key], right = b[sort.key];
    const tie = () => alphabet.compare(a.question, b.question) || alphabet.compare(a.id, b.id);
    if (left == null) return right == null ? tie() : 1;
    if (right == null) return -1;
    const comparison = typeof left === "number" && typeof right === "number"
      ? left - right : alphabet.compare(String(left), String(right));
    return (sort.direction === "ascending" ? comparison : -comparison) || tie();
  }),
  [source,search,category,sort,probability,volume]);
  return <section className="panel explorer-panel">
    <div className="filter-bar">
      <label className="search-input"><Search size={18}/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search markets…" aria-label="Search markets"/></label>
      <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option>All categories</option>{categories.map((c) => <option key={c}>{c}</option>)}</select>
      <select aria-label="Probability" value={probability} onChange={(e) => setProbability(e.target.value)}><option>Any probability</option><option>50% or more</option><option>Below 50%</option></select>
      <select aria-label="Volume" value={volume} onChange={(e) => setVolume(e.target.value)}><option>Any volume</option><option>$2M or more</option></select>
    </div>
    <div className="result-count">{markets.length} {markets.length === 1 ? "market" : "markets"}</div>
    {markets.length ? <MarketSnapshotTable markets={markets} comparisonHours={comparisonHours} showLiquidity sort={sort} onSort={sortBy}/> :
      <p className="empty-state">{emptyMessage ?? "No open markets match these filters."}</p>}
  </section>;
}
