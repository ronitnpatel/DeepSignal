export type Forecast = {
  marketId: string; question?: string; reportId?: string | null; category: string; predictedAt: string; informationCutoff: string;
  model?: string | null; marketObservedAt?: string | null;
  closesAt?: string | null; marketProbability: number; aiProbability: number | null; resolvedAt: string | null; outcome: 0 | 1 | null;
};
export type CalibrationBin = {
  label: string; count: number; predicted: number | null; observed: number | null;
  firstResolvedAt: string | null; lastResolvedAt: string | null;
};

export const brierError = (probability: number, outcome: number) => (probability - outcome) ** 2;

export function binaryLogLoss(probability: number, outcome: 0 | 1) {
  const bounded = Math.min(1 - 1e-15, Math.max(1e-15, probability));
  return outcome === 1 ? -Math.log(bounded) : -Math.log1p(-bounded);
}

export function evaluateForecasts(records: Forecast[]) {
  const valid = records.filter((r) => {
    const predicted = Date.parse(r.predictedAt), cutoff = Date.parse(r.informationCutoff);
    return Number.isFinite(predicted) && Number.isFinite(cutoff) && cutoff <= predicted &&
      Number.isFinite(r.marketProbability) && r.marketProbability >= 0 && r.marketProbability <= 1 &&
      (r.aiProbability === null || (Number.isFinite(r.aiProbability) && r.aiProbability >= 0 && r.aiProbability <= 1));
  });
  const resolved = valid.filter((r) => (r.outcome === 0 || r.outcome === 1) && r.resolvedAt !== null &&
    Date.parse(r.resolvedAt) > Date.parse(r.predictedAt));
  const pending = valid.filter((r) => r.outcome === null && r.resolvedAt === null);
  const paired = resolved.filter((r) => r.aiProbability !== null);
  const metrics = (probabilities: number[], outcomes: (0 | 1)[], resolvedTimes: readonly string[] = []) => {
    if (!probabilities.length) return null;
    const brier = probabilities.reduce((s,p,i) => s+brierError(p,outcomes[i]),0)/probabilities.length;
    const logLoss = probabilities.reduce((s,p,i) => s + binaryLogLoss(p, outcomes[i]),0)/probabilities.length;
    const accuracy = probabilities.filter((p,i) => Number(p >= .5) === outcomes[i]).length/probabilities.length;
    const calibration: CalibrationBin[] = Array.from({length:5},(_,i) => {
      const indexes = probabilities.map((p,j) => ({p,j})).filter(({p}) => p >= i*.2 && (i === 4 ? p <= 1 : p < (i+1)*.2));
      const timestamps = indexes.flatMap(({ j }) => resolvedTimes[j] ? [resolvedTimes[j]] : [])
        .sort((a, b) => Date.parse(a) - Date.parse(b));
      return { label: `${i*20}–${(i+1)*20}%`, count: indexes.length,
        firstResolvedAt: timestamps[0] ?? null, lastResolvedAt: timestamps.at(-1) ?? null,
        predicted: indexes.length ? indexes.reduce((s,{p}) => s+p,0)/indexes.length : null,
        observed: indexes.length ? indexes.reduce((s,{j}) => s+outcomes[j],0)/indexes.length : null };
    });
    return { brier, logLoss, accuracy, calibration };
  };
  const outcomes = paired.map((r) => r.outcome!);
  const pairedTimes = paired.map((r) => r.resolvedAt!);
  return {
    forecastCount: valid.length, count: resolved.length, pairedCount: paired.length, excluded: records.length-valid.length,
    coverage: valid.length ? valid.filter((r) => r.aiProbability !== null).length/valid.length : null,
    ai: metrics(paired.map((r) => r.aiProbability!), outcomes, pairedTimes),
    pendingForecasts: pending.map((forecast) => ({
      marketId: forecast.marketId,
      question: forecast.question ?? "Market " + forecast.marketId,
      reportId: forecast.reportId ?? null,
      predictedAt: forecast.predictedAt,
      closesAt: forecast.closesAt ?? null,
      marketObservedAt: forecast.marketObservedAt ?? null,
      marketProbability: forecast.marketProbability,
      aiProbability: forecast.aiProbability,
    })).sort((a,b) => {
      if (a.closesAt && b.closesAt) return Date.parse(a.closesAt) - Date.parse(b.closesAt) || a.marketId.localeCompare(b.marketId);
      if (a.closesAt) return -1;
      if (b.closesAt) return 1;
      return a.marketId.localeCompare(b.marketId);
    }),
    resolvedMarkets: resolved.map((forecast) => ({
      marketId: forecast.marketId,
      question: forecast.question ?? "Market " + forecast.marketId,
      reportId: forecast.reportId ?? null,
      predictedAt: forecast.predictedAt,
      resolvedAt: forecast.resolvedAt!,
      outcome: forecast.outcome!,
      marketObservedAt: forecast.marketObservedAt ?? null,
      marketProbability: forecast.marketProbability,
      aiProbability: forecast.aiProbability,
      marketBrier: brierError(forecast.marketProbability, forecast.outcome!),
      aiBrier: forecast.aiProbability === null ? null : brierError(forecast.aiProbability, forecast.outcome!),
    })).sort((a,b) => Date.parse(b.resolvedAt) - Date.parse(a.resolvedAt) || a.marketId.localeCompare(b.marketId)),
    marketAll: metrics(resolved.map((r) => r.marketProbability), resolved.map((r) => r.outcome!), resolved.map((r) => r.resolvedAt!)),
    market: metrics(paired.map((r) => r.marketProbability), outcomes, pairedTimes),
    categories: [...new Set(paired.map((r) => r.category))].map((category) => {
      const rows = paired.filter((r) => r.category === category);
      return { category, count: rows.length,
        aiBrier: metrics(rows.map((r) => r.aiProbability!),rows.map((r) => r.outcome!))!.brier,
        marketBrier: metrics(rows.map((r) => r.marketProbability),rows.map((r) => r.outcome!))!.brier };
    }),
  };
}
