import pg, { type PoolClient } from "pg";
import type { ProviderMarket } from "./market-provider.ts";
import type { ResearchReport } from "./research-graph.ts";

let pool: InstanceType<typeof pg.Pool> | undefined;
export function databaseConfigured() {
  return Boolean(process.env.DATABASE_URL);
}
export function database() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  return pool ??= new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000,
  });
}
export async function closeDatabase() {
  if (pool) { const current = pool; pool = undefined; await current.end(); }
}

async function writeMarkets(client: PoolClient, markets: ProviderMarket[]) {
  const unique = [...new Map(markets.map((m) => [m.provider + ":" + m.id, m])).values()];
  if (!unique.length) return;
  await client.query(`
    with input as (
      select value as m from jsonb_array_elements($1::jsonb)
    ), saved as (
      insert into markets(provider, provider_market_id, question, description, category, closes_at)
      select m->>'provider', m->>'id', m->>'question', m->>'description', m->>'category',
        case when m->>'closes' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then (m->>'closes')::timestamptz else null end
      from input where true
      on conflict (provider, provider_market_id) do update set
        question = excluded.question, description = excluded.description,
        category = excluded.category, closes_at = excluded.closes_at
      returning id, provider, provider_market_id
    )
    insert into market_snapshots(market_id, observed_at, provider, probability, volume_24h, liquidity, status, payload)
    select s.id, (i.m->>'observedAt')::timestamptz, s.provider, (i.m->>'probability')::double precision,
      (i.m->>'volume24h')::numeric, (i.m->>'liquidity')::numeric, 'available', i.m
    from input i join saved s on s.provider = i.m->>'provider' and s.provider_market_id = i.m->>'id'
    on conflict (market_id, observed_at) do nothing
  `, [JSON.stringify(unique)]);
}

export async function saveMarkets(markets: ProviderMarket[]) {
  const client = await database().connect();
  try {
    await client.query("begin");
    await writeMarkets(client, markets);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally { client.release(); }
}

export async function latestStoredMarkets(limit = 50, focusedOnly = false): Promise<ProviderMarket[]> {
  const result = await database().query(`
    select payload from (
      select distinct on (s.market_id) s.market_id, s.payload, s.observed_at, s.volume_24h
      from market_snapshots s join markets m on m.id = s.market_id
      where s.payload is not null and s.provider = $1 and (m.closes_at is null or m.closes_at > now())
        and (not $3::boolean or s.payload->'focused' = 'true'::jsonb)
        and not exists (select 1 from market_outcomes o where o.market_id = s.market_id and o.resolved_at is not null)
      order by s.market_id, s.observed_at desc
    ) latest order by volume_24h desc nulls last limit $2
  `, ["Polymarket", limit, focusedOnly]);
  return result.rows.map((r: { payload: ProviderMarket }) => r.payload);
}

export async function saveResearchReport(report: ResearchReport) {
  const client = await database().connect();
  try {
    await client.query("begin");
    await writeMarkets(client, [report.market]);
    const saved = await client.query(`
      insert into research_reports(market_id, generated_at, model, information_cutoff, report)
      select id, $3::timestamptz, $4, $3::timestamptz, $5::jsonb from markets
      where provider = $1 and provider_market_id = $2 returning id, market_id
    `, [report.market.provider, report.market.id, report.generatedAt, report.model, JSON.stringify(report)]);
    if (!saved.rows.length) throw new Error("Market was not stored");
    await client.query(`
      insert into forecasts(market_id, report_id, predicted_at, information_cutoff, market_probability,
        ai_probability, confidence, model)
      values ($1, $2, $3, $3, $4, $5, $6, $7)
    `, [saved.rows[0].market_id, saved.rows[0].id, report.generatedAt, report.market.probability,
      report.content.estimate, report.content.confidence, report.estimateMethod ?? report.model]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally { client.release(); }
}

export async function storedReport(id: string, reportId?: string): Promise<ResearchReport | null> {
  const result = await database().query(`
    select r.report from research_reports r join markets m on m.id = r.market_id
    where m.provider = $1 and m.provider_market_id = $2 and ($3::text is null or r.id::text = $3)
    order by r.generated_at desc, r.id desc limit 1
  `, ["Polymarket", id, reportId ?? null]);
  return result.rows[0]?.report ?? null;
}

export async function storedRecentReports(): Promise<ResearchReport[]> {
  const db = database();
  const { rows: [publication] } = await db.query(
    "select to_regclass('deepsignal_ingestion.research_report_pins') is not null as configured",
  );
  if (publication.configured) {
    const { rows: pinned } = await db.query(`
      select r.report from deepsignal_ingestion.research_report_pins p
      join research_reports r on r.id = p.report_id
      order by r.generated_at desc, r.id desc
    `);
    if (pinned.length) return pinned.map((row: { report: ResearchReport }) => row.report);
  }
  const result = await db.query(`
    select report from (
      select distinct on (r.market_id) r.market_id, r.report, r.generated_at
      from research_reports r order by r.market_id, r.generated_at desc, r.id desc
    ) latest order by generated_at desc limit 10
  `);
  return result.rows.map((r: { report: ResearchReport }) => r.report);
}
export async function storedMarket(id: string): Promise<ProviderMarket | null> {
  const result = await database().query(
    "select s.payload from market_snapshots s join markets m on m.id = s.market_id where m.provider = $1 and m.provider_market_id = $2 and s.payload is not null order by s.observed_at desc limit 1",
    ["Polymarket", id]);
  return result.rows[0]?.payload ?? null;
}

export async function storedHistory(id: string): Promise<import("./market-provider.ts").PricePoint[]> {
  const result = await database().query(
    "select s.observed_at, s.probability from market_snapshots s join markets m on m.id = s.market_id where m.provider = $1 and m.provider_market_id = $2 and s.observed_at >= now() - interval '24 hours' and s.probability is not null order by s.observed_at desc limit 1000",
    ["Polymarket", id]);
  return result.rows.reverse().map((r: { observed_at: Date; probability: number }) => ({
    timestamp: r.observed_at.toISOString(), value: r.probability,
  }));
}

export async function pruneMarketSnapshots(cutoff: Date): Promise<number> {
  const result = await database().query(`
    delete from market_snapshots as snapshot
    where snapshot.observed_at < $1::timestamptz
      and exists (
        select 1 from market_snapshots as newer
        where newer.market_id = snapshot.market_id
          and newer.observed_at > snapshot.observed_at
      )
  `, [cutoff.toISOString()]);
  return result.rowCount ?? 0;
}
