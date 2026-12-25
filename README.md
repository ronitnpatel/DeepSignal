# DeepSignal

[**Open the live DeepSignal site**](https://deepsignal-portfolio.vercel.app)

DeepSignal is a market intelligence application I built to automate two research tasks. It turns a live Polymarket question into a cited research brief you can ask follow-up questions about, and it monitors Polymarket and Kalshi for price gaps on the same NFL and NBA game-winner outcomes.

- **AI Research** uses a LangGraph workflow to retrieve market-specific evidence, calculate market statistics, and generate a structured report with Groq. A verification stage checks citation IDs and applies source and fixture checks before the report is displayed.
- **Arbitrage Watch** matches the same outcomes across exchanges, ranks games by absolute price gap, and tracks changes over time. A Python agent runs market tools and uses Groq to select relevant evidence. Each explanation includes source links and a trace of the tools that ran.
- **Automated data collection** uses Supabase Cron and PostgreSQL to capture market snapshots every 15 minutes. The Next.js application and Python endpoint run together on Vercel.

## Try the workflows

| Open | What to try |
| --- | --- |
| [AI Research](https://deepsignal-portfolio.vercel.app/research) | Pick a live market, generate a report, expand a citation, and ask “What needs to happen for this market to resolve YES?” |
| [Ask the Market Agent](https://deepsignal-portfolio.vercel.app/cross-market/agent) | Ask “What is the biggest NBA gap?” and expand **View agent steps** to see the market lookup, outcome comparison, history lookup, and evidence selection. |
| [Disagreement Hunter](https://deepsignal-portfolio.vercel.app/cross-market/hunter) | Open a ranked matchup and select **Explain this gap** to see the evidence behind the price comparison. |

## AI Research

**Evidence retrieval → quantitative analysis → structured generation → verification**

1. **Load the question and market rules.** The workflow starts with the current Polymarket price, settlement criteria, close time, and available price history. The report presents the market-implied probability alongside the evidence needed to interpret it.
2. **Call source adapters.** The market category and contract rules guide retrieval. Sports adapters look for official injury reports and dated team news. Economic adapters use releases and calendars from agencies such as the Federal Reserve, BLS, and BEA. Finance and crypto adapters retrieve evidence from sources such as SEC filings, issuer releases, index notices, and timestamped price feeds.
3. **Calculate market statistics in TypeScript.** The quantitative stage computes movement, momentum, and volatility from observed prices and passes the results into the report context.
4. **Generate with a JSON schema.** Groq receives the market rules, retrieved excerpts, and calculated statistics. It returns a summary, evidence relevant to YES and NO, and open questions. The UI displays expandable citations back to the excerpts.
5. **Verify the output.** Code checks citation IDs against the retrieved evidence, screens which source types can support outcome arguments, and checks cited home and away results. Independent estimates are gated on evidence or a separately verified forecasting method.

**Ask this report** is a second AI workflow. It gives Groq the report and its source excerpts as context, validates returned citation IDs, and handles questions outside that evidence with an explicit insufficient-evidence response. The public app uses signed, time-limited report context for follow-ups.

## Arbitrage Watch

Arbitrage Watch is a screening tool for price discrepancies. Python matches open NFL and NBA game-winner contracts by league, game date, and canonical team identifiers. It compares the same team outcome on both venues and calculates the signed gap as **Kalshi price − Polymarket price**, in percentage points.

| Tab | Functionality |
| --- | --- |
| **Matched Markets** | Lists both teams and venue prices side by side. Games are ordered by the largest absolute gap across either team, with search, league filters, and color-coded direction and magnitude. |
| **Disagreement Hunter** | Surfaces the five widest gaps, tracks their one-hour and 24-hour movement, and flags larger gaps when reported volume on both venues exceeds each venue’s recent median. |
| **Ask the Market Agent** | Uses a league or team from a natural-language question to find a relevant game and explain its venue prices, gap direction, snapshot history, and reported volume. |

### Tool calling and the execution trace

The Python agent routes requests to application tools for **live market lookup or ranked snapshot lookup**, **same-outcome comparison**, and **historical snapshot retrieval**. Named-team and league rules drive tool routing. Python calculates every quoted price comparison and produces a set of labeled evidence statements.

Groq selects one or two supporting evidence IDs for the question. The application validates those IDs and assembles the answer from the calculated facts. The visible trace records which tools ran and the evidence-selection status. Answers include the observation time and links to both market listings.

## Engineering details

| Layer | Implementation |
| --- | --- |
| Application | Next.js App Router, React, and TypeScript for the web workspace and research API. |
| Research orchestration | LangGraph for explicit stages, category-aware retrieval for source selection, and Groq for schema-constrained report generation and follow-up Q&A. |
| Cross-venue analysis | Python for market identity matching, quote normalization, gap ranking, snapshot comparisons, and the agent’s tool workflow. |
| Persistence and automation | Supabase PostgreSQL for hosted snapshots and saved research records. Supabase Cron runs ingestion, refreshes published data, and checks forecast settlements. |
| Deployment | Vercel serves the Next.js app and the Python function from the same repository. The standard local launcher starts both runtimes. |

The [Markets workspace](https://deepsignal-portfolio.vercel.app/markets) also provides a searchable Polymarket feed with filters, sortable columns, and market-level history. It covers NFL and NBA games, U.S. economic releases and Fed decisions, major indices, company earnings, and Bitcoin and Ethereum price thresholds.

### Code map

- [Research graph](src/lib/research-graph.ts), [evidence retrieval](src/lib/evidence.ts), and [report Q&A](src/lib/report-chat.ts)
- [Python market matching](cross_market/venues.py), [agent tools and evidence selection](cross_market/workflow.py), and [Vercel Python endpoint](api/crossmarket.py)
- [Hosted ingestion commands](scripts/hosted-ingestion.ts), [cross-venue snapshot storage](supabase/cross-market.sql), and [capture schedule](supabase/cross-market-schedule.sql)
