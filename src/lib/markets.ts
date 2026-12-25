export const categories = [
  "Politics", "Economics", "Financial Markets", "Cryptocurrency",
  "Sports", "Technology", "World Events", "Other",
] as const;

export type Category = (typeof categories)[number];
export const formatVolume = (value: number) =>
  value >= 1_000_000 ? `$${(value / 1_000_000).toFixed(2)}M` :
    value >= 1_000 ? `$${(value / 1_000).toFixed(0)}K` : `$${value.toFixed(0)}`;
export const formatChange = (value: number) =>
  `${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(1)} pp`;
export const formatProbability = (value: number) => `${Math.round(value * 100)}%`;
export function liveMarketHref(id: string, slug?: string): string {
  const path = "/live/" + encodeURIComponent(id);
  return slug ? path + "?slug=" + encodeURIComponent(slug) : path;
}
