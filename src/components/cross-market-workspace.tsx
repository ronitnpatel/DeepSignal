"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { formatEasternTime } from "@/lib/display-time";

type League = "NFL" | "NBA";
type Source = { name: string; url: string };
type Side = {
  code: string;
  team: string;
  polymarket: number;
  kalshi: number;
  gap: number;
  kalshiMethod: string;
  kalshiVolume: number | null;
};
type Market = {
  id: string;
  league: League;
  title: string;
  gameTime: string;
  sides: Side[];
  polymarketVolume: number | null;
  sources: Source[];
  outcome?: string;
  history?: { oneHour: { gap: number } | null; oneDay: { gap: number } | null };
  signal?: string;
};
type Board = { asOf: string; rows: Market[]; warnings: Partial<Record<League, string>>; note?: string };
type Answer = {
  answer: string;
  trace: { tool: string; detail: string }[];
  sources: Source[];
  asOf: string;
  warnings: string[];
};

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const price = (value: number) => value.toFixed(2) + "%";
function points(value: number | undefined) {
  if (value === undefined) return "Unavailable";
  return (value > 0 ? "+" : "") + value.toFixed(2) + " pp";
}

function VenuePrice({ venue, value }: { venue: "polymarket" | "kalshi"; value: number }) {
  return <span className="cross-market-price" data-venue={venue}>{price(value)}</span>;
}

function MarketGap({ value }: { value: number }) {
  const magnitude = Math.abs(value);
  const emphasis = magnitude >= 5 ? "strong" : magnitude >= 3 ? "moderate" : "low";
  const direction = value > 0 ? "Kalshi higher" : value < 0 ? "Polymarket higher" : "Same price";
  return <span className="cross-market-gap-value">
    <strong className="cross-market-gap-number" data-emphasis={emphasis}>{points(value)}</strong>
    <span className="cross-market-gap-direction">{direction}</span>
  </span>;
}

async function getResult<T>(hosted: boolean, operation: string, signal?: AbortSignal, body?: object): Promise<T> {
  const url = hosted ? "/api/crossmarket?operation=" + operation : "/api/cross-market/" + operation;
  const response = await fetch(url, {
    signal,
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Cross-Market data is unavailable.");
  return result as T;
}

function Sources({ sources }: { sources: Source[] }) {
  return <span className="cross-market-sources">{sources.map(source => <a key={source.name} className="back-link"
    href={source.url} target="_blank" rel="noreferrer">{source.name}</a>)}</span>;
}

function AnswerView({ result }: { result: Answer }) {
  return <div className="cross-market-answer" role="status">
    <p>{result.answer}</p>
    {result.warnings.map(warning => <p key={warning} className="panel-description">{warning}</p>)}
    <p className="panel-description">Data as of <time dateTime={result.asOf}>{formatEasternTime(result.asOf)}</time></p>
    {result.sources.length > 0 && <p><strong>Sources </strong><Sources sources={result.sources}/></p>}
    <details>
      <summary>View agent steps</summary>
      <ol>{result.trace.map(step => <li key={step.tool}><strong>{step.tool}</strong> · {step.detail}</li>)}</ol>
    </details>
  </div>;
}

function ExplainGame({ market, hosted }: { market: Market; hosted: boolean }) {
  const [result, setResult] = useState<Answer>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function explain() {
    setBusy(true);
    setError("");
    try {
      setResult(await getResult<Answer>(hosted, "explain", undefined, { marketId: market.id }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The explanation is temporarily unavailable.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="outline-button" onClick={explain} disabled={busy}>
      {busy ? "Checking evidence…" : result ? "Refresh explanation" : "Explain this gap"}
    </button>
    {error && <p role="alert" className="panel-description">{error}</p>}
    {result && <AnswerView result={result}/>}
  </>;
}

export function CrossMarketBoard({ view, hosted }: { view: "markets" | "hunter"; hosted: boolean }) {
  const hunter = view === "hunter";
  const [board, setBoard] = useState<Board>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [league, setLeague] = useState("all");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const data = await getResult<Board>(hosted, view, controller.signal);
        if (!controller.signal.aborted) {
          setBoard(data);
          setError("");
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setError(error instanceof Error ? error.message : "Cross-Market data is unavailable.");
        }
      }
    }
    void load();
    const interval = setInterval(load, 60_000);
    return () => {
      clearInterval(interval);
      controller.abort();
    };
  }, [view, refresh, hosted]);

  const results = (board?.rows ?? []).filter(row => (league === "all" || league === row.league)
    && row.title.toLowerCase().includes(query.trim().toLowerCase()));

  return <section className="panel detail-panel">
    <div className="panel-heading">
      <h2>{hunter ? "Largest price gaps" : "Matched markets"}</h2>
      <button type="button" className="outline-button" onClick={() => setRefresh(previous => previous + 1)}>
        <RefreshCw size={14}/> Refresh
      </button>
    </div>
    <p className="panel-description">{hunter
      ? "The five largest gaps from the latest 15-minute snapshot, ranked by absolute size."
      : "Games are ranked by the largest absolute gap for either team. Quotes refresh at most once per minute."}
      {" "}Gap is Kalshi minus Polymarket in percentage points (pp).</p>
    {board && <p className="panel-description">{error ? "Last loaded data" : hunter ? "Snapshot" : "Quotes retrieved"}{" "}
      <time dateTime={board.asOf}>{formatEasternTime(board.asOf)}</time></p>}
    {error && <p role="alert" className="panel-description">{error}</p>}
    {board?.note && <p role="status" className="panel-description">{board.note}</p>}
    {Object.values(board?.warnings ?? {}).map(warning => <p key={warning} role="status" className="panel-description">{warning}</p>)}
    {!hunter && <div className="filter-bar cross-market-filters">
      <label>Search teams <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Team name"/></label>
      <label>League <select value={league} onChange={event => setLeague(event.target.value)}>
        <option value="all">All leagues</option><option>NFL</option><option>NBA</option>
      </select></label>
    </div>}
    {!board && !error && <p role="status" className="panel-description">Loading {hunter ? "snapshots" : "live quotes"}…</p>}
    {board && !results.length && <p className="panel-description">{board.rows.length
      ? "No markets match these filters." : "There are no verified matches in the current three-day window."}</p>}
    {results.length > 0 && (hunter ? <div className="cross-market-rankings">
      {results.map(market => {
        const side = market.sides.find(outcome => outcome.code === market.outcome);
        if (!side) return null;
        return <article key={market.id} className="cross-market-gap">
          <div className="panel-heading"><h3>{market.title}</h3><strong>{market.signal}</strong></div>
          <p className="cross-market-quote-summary">
            <span>{side.team}</span>
            <span>Polymarket <VenuePrice venue="polymarket" value={side.polymarket}/></span>
            <span>Kalshi <VenuePrice venue="kalshi" value={side.kalshi}/></span>
            <MarketGap value={side.gap}/>
          </p>
          <p className="panel-description">1h change {points(market.history?.oneHour?.gap)}
            {" · "}24h change {points(market.history?.oneDay?.gap)}</p>
          <p><Sources sources={market.sources}/></p>
          <ExplainGame market={market} hosted={hosted}/>
        </article>;
      })}
    </div> : <div className="table-scroll"><table className="market-table cross-market-table">
      <thead><tr>
        <th scope="col">Game</th><th scope="col">Winner</th><th scope="col">Polymarket</th>
        <th scope="col">Kalshi</th><th scope="col">Gap</th><th scope="col">Polymarket 24h volume</th>
        <th scope="col">Kalshi 24h contracts</th>
      </tr></thead>
      {results.map(market => {
        const sides = [...market.sides].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
        return <tbody key={market.id}>
          {sides.map((side, index) => <tr key={side.code}>
            {index === 0 && <th scope="rowgroup" rowSpan={sides.length}>
              {market.title}<div className="panel-description">{market.league} · <time dateTime={market.gameTime}>
                {formatEasternTime(market.gameTime)}</time></div><Sources sources={market.sources}/>
            </th>}
            <th scope="row">{side.team}</th>
            <td><VenuePrice venue="polymarket" value={side.polymarket}/></td>
            <td title={side.kalshiMethod}><VenuePrice venue="kalshi" value={side.kalshi}/></td>
            <td><MarketGap value={side.gap}/></td>
            {index === 0 && <td rowSpan={sides.length}>
              {market.polymarketVolume === null ? "Unavailable" : "$" + whole.format(market.polymarketVolume)}
            </td>}
            <td>{side.kalshiVolume === null ? "Unavailable" : whole.format(side.kalshiVolume)}</td>
          </tr>)}
        </tbody>;
      })}
    </table></div>)}
    <p className="panel-description">{hunter
      ? "A gap of at least 3 pp is flagged as elevated volume only when both venues exceed their own recent median."
      : "Polymarket reports event volume in dollars. Kalshi reports contracts for each team. Kalshi quotes use the available bid/ask midpoint or the last trade."}</p>
  </section>;
}

const starterQuestions = ["What is the biggest NBA gap?", "What is the biggest NFL gap?"];

export function CrossMarketAgent({ hosted }: { hosted: boolean }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Answer>();

  async function ask(prompt: string) {
    setQuestion(prompt);
    setError("");
    setResult(undefined);
    setBusy(true);
    try {
      setResult(await getResult<Answer>(hosted, "ask", undefined, { question: prompt }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The agent is temporarily unavailable.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (question.trim() && !busy) void ask(question.trim());
  }

  return <section className="panel detail-panel">
    <h2>Ask the Market Agent</h2>
    <p className="panel-description">Ask about the biggest gap in a league or name a team to compare live prices and snapshot history.</p>
    <div className="filter-bar">
      {starterQuestions.map(prompt => <button key={prompt} className="outline-button" type="button"
        disabled={busy} onClick={() => void ask(prompt)}>{prompt}</button>)}
    </div>
    <form className="report-qa-form cross-market-agent-form" onSubmit={submit}>
      <label htmlFor="cross-market-question">Question</label>
      <div>
        <input id="cross-market-question" value={question} onChange={event => setQuestion(event.target.value)}
          maxLength={400} disabled={busy} required/>
        <button className="primary-button" disabled={busy || !question.trim()}>
          {busy ? "Checking markets…" : "Ask agent"}
        </button>
      </div>
    </form>
    {error && <p role="alert" className="panel-description">{error}</p>}
    {result && <AnswerView result={result}/>}
    <p className="panel-description">For news and other outside evidence, open <Link className="back-link" href="/research">AI Research</Link>.</p>
  </section>;
}
