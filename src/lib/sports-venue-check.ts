import type { Evidence } from "./evidence.ts";

function normalized(text: string) {
  return text.toLowerCase()
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/\s*-\s*/g, "-")
    .replace(/\bb['’]mouth\b/g, "bournemouth")
    .replace(/\bcoventry city\b/g, "coventry");
}

export function contradictsFormVenue(claim: string, sources: Evidence[]): boolean {
  const form = sources.filter((source) => source.kind === "recent form");
  for (const sentence of normalized(claim).split(/[.!?](?=\s|$)/)) {
    const scores = [...sentence.matchAll(/\b\d+-\d+\b/g)];
    if (scores.length !== 1) continue;
    const [score] = scores;
    const subject = sentence.slice(0, score.index);
    const away = /\b(?:away|on the road)\b/.test(sentence);
    const home = /\b(?:home|at their own ground)\b/.test(sentence);
    if (away === home) continue;
    const matchingVenues = new Set<string>();
    for (const source of form) {
      for (const line of normalized(source.excerpt).split("\n")) {
        const team = line.split(" results (listed", 1)[0];
        if (!subject.includes(team)) continue;
        for (const row of line.matchAll(/\b(\d+-\d+) vs ([^|()]+?)\s*\(([ha])\)/g)) {
          if (row[1] === score[0] && sentence.includes(row[2].trim())) matchingVenues.add(row[3]);
        }
      }
    }
    if (matchingVenues.size === 1 && matchingVenues.has(home ? "a" : "h")) return true;
  }
  return false;
}