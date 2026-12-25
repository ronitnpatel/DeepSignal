import { database } from "./database.ts";
import type { Forecast } from "./evaluation.ts";
import { PolymarketProvider, type BinaryResolution } from "./market-provider.ts";

type PendingMarket = { marketId: string; assetId: string; outcomeLabel: string; oppositeLabel: string };

async function pendingMarkets(): Promise<PendingMarket[]> {
  const { rows } = await database().query<PendingMarket>(`
    select distinct on (m.id) m.provider_market_id as "marketId",
      r.report #>> '{market,outcomeAssetId}' as "assetId",
      coalesce(r.report #>> '{market,outcomeLabel}', 'Yes') as "outcomeLabel",
      coalesce(r.report #>> '{market,oppositeOutcomeLabel}', 'No') as "oppositeLabel"
    from forecasts f join markets m on m.id = f.market_id
    join research_reports r on r.id = f.report_id
    where m.provider = 'Polymarket' and f.evaluation_status = 'pending'
      and m.closes_at <= now() and f.predicted_at < m.closes_at
      and r.report #>> '{market,outcomeAssetId}' ~ '^[0-9]{1,80}$'
    order by m.id, f.predicted_at asc, f.id asc
  `);
  return rows;
}

export async function recordResolution(id: string, resolution: BinaryResolution) {
  const { rowCount } = await database().query(`
    with market as (
      select id, closes_at from markets where provider = 'Polymarket' and provider_market_id = $1
    ), saved as (
      insert into market_outcomes(market_id, label, resolved_value, resolved_at)
      select market.id, outcome.label, outcome.value, $3::timestamptz
      from market cross join (values ('Yes', $2::integer), ('No', 1-$2::integer)) as outcome(label, value)
      on conflict (market_id, label) do update
      set resolved_value = excluded.resolved_value, resolved_at = excluded.resolved_at
    )
    update forecasts f set outcome = $2, resolved_at = $3, evaluation_status = 'resolved'
    from market where f.market_id = market.id and f.evaluation_status = 'pending'
      and f.information_cutoff <= f.predicted_at
      and f.predicted_at < market.closes_at and f.predicted_at < $3::timestamptz
  `, [id, resolution.outcome, resolution.resolvedAt]);
  return rowCount ?? 0;
}

export async function syncForecastOutcomes(provider = new PolymarketProvider()) {
  const markets = await pendingMarkets();
  let resolved = 0, updated = 0, failed = 0;
  for (const market of markets) {
    try {
      const resolution = await provider.getBinaryResolution(market.assetId, market.outcomeLabel, market.oppositeLabel);
      if (!resolution) continue;
      updated += await recordResolution(market.marketId, resolution);
      resolved++;
    } catch {
      failed++;
      console.error("Could not check the resolution for Polymarket market " + market.marketId);
    }
  }
  return { checked: markets.length, resolved, updated, failed };
}

export async function liveForecasts(): Promise<Forecast[]> {
  const { rows } = await database().query<{
    marketId: string; question: string; reportId: string | null; category: string; predictedAt: Date; informationCutoff: Date; closesAt: Date | null;
    model: string | null; marketObservedAt: string | null;
    marketProbability: number; aiProbability: number | null; resolvedAt: Date | null; outcome: 0 | 1 | null;
  }>(`
    select distinct on (m.id) m.provider_market_id as "marketId", m.question, f.report_id::text as "reportId", coalesce(m.category, 'Other') as category,
      f.predicted_at as "predictedAt", f.information_cutoff as "informationCutoff", m.closes_at as "closesAt",
      f.model, r.report #>> '{market,observedAt}' as "marketObservedAt",
      f.market_probability as "marketProbability", f.ai_probability as "aiProbability",
      f.resolved_at as "resolvedAt", f.outcome
    from forecasts f join markets m on m.id = f.market_id
    left join research_reports r on r.id = f.report_id
    where m.provider = 'Polymarket' and f.predicted_at < m.closes_at
      and f.information_cutoff <= f.predicted_at
    order by m.id, f.predicted_at asc, f.id asc
  `);
  return rows.map((row) => ({
    ...row, predictedAt: row.predictedAt.toISOString(),
    closesAt: row.closesAt?.toISOString() ?? null,
    informationCutoff: row.informationCutoff.toISOString(), resolvedAt: row.resolvedAt?.toISOString() ?? null,
    marketObservedAt: row.marketObservedAt && Number.isFinite(Date.parse(row.marketObservedAt)) ? row.marketObservedAt : null,
  }));
}
