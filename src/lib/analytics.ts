export type AnalyticsPoint = { timestamp: string; probability: number; volume?: number | null };
export type Analytics = {
  change: number | null;
  relativeChange: number | null;
  volatility: number | null;
  momentum: number | null;
  components: { movement: number | null; volume: number | null; volatility: number | null };
  anomalyScore: number | null;
};

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
export function standardDeviation(values: number[]): number | null {
  if (values.length < 2) return null;
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value-average)**2, 0) / (values.length-1));
}
export function zScore(value: number, baseline: number[]): number | null {
  if (baseline.length < 5) return null;
  const deviation = standardDeviation(baseline);
  return deviation === null || deviation < 1e-10 ? null : (value - mean(baseline)) / deviation;
}

// Differences are between observations. Comparisons require a consistent sampling cadence.
export function analyzeMarket(points: AnalyticsPoint[]): Analytics {
  const sorted = [...points].filter((p) => Number.isFinite(Date.parse(p.timestamp)) &&
    Number.isFinite(p.probability) && p.probability >= 0 && p.probability <= 1)
    .sort((a,b) => Date.parse(a.timestamp)-Date.parse(b.timestamp));
  const unique = sorted.filter((p,i) => i === sorted.length-1 || p.timestamp !== sorted[i+1].timestamp);
  const deltas = unique.slice(1).map((p,i) => p.probability - unique[i].probability);
  const first = unique[0]?.probability, last = unique.at(-1)?.probability;
  const change = unique.length >= 2 ? last! - first! : null;
  const relativeChange = change !== null && first > 0 ? change / first : null;
  const volatility = standardDeviation(deltas);
  const recent = deltas.slice(-5);
  const momentum = recent.length ? mean(recent) : null;
  const movement = deltas.length ? zScore(deltas.at(-1)!, deltas.slice(0,-1)) : null;
  const volumes = unique.map((p) => p.volume).filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0);
  const volume = unique.at(-1)?.volume != null && volumes.length >= 6 ? zScore(volumes.at(-1)!, volumes.slice(0,-1)) : null;
  const rollingVolatility: number[] = [];
  for (let i = 5; i <= deltas.length; i++) {
    const value = standardDeviation(deltas.slice(i-5,i));
    if (value !== null) rollingVolatility.push(value);
  }
  const volatilityScore = rollingVolatility.length ? zScore(rollingVolatility.at(-1)!, rollingVolatility.slice(0,-1)) : null;
  const scores = [movement, volume, volatilityScore].filter((v): v is number => v !== null);
  const anomalyScore = scores.length ? Math.round(mean(scores.map((v) => Math.min(Math.abs(v), 5)/5))*100) : null;
  return { change, relativeChange, volatility, momentum, components: { movement, volume, volatility: volatilityScore }, anomalyScore };
}
