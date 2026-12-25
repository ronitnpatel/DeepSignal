import { load } from "cheerio";
import type { Evidence } from "./evidence.ts";

export type PrimarySource = Omit<Evidence, "id">;
export type SourceResult = { sources: PrimarySource[]; warnings: string[] };
export const clean = (value: string) => value.replace(/\s+/g, " ").trim();

export async function sourceResponse(url: string | URL, headers?: Record<string, string>) {
  const response = await fetch(url, { cache: "no-store", redirect: "error",
    signal: AbortSignal.timeout(6500), headers });
  if (!response.ok) throw new Error("Source returned HTTP " + response.status);
  return response;
}

export async function sourceHtml(url: string | URL, headers?: Record<string, string>) {
  const response = await sourceResponse(url, headers);
  if (!response.headers.get("content-type")?.includes("text/html")) throw new Error("Expected HTML source");
  return load(await response.text());
}

const et = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function easternDay(time: number) {
  return Object.fromEntries(et.formatToParts(time).map(part => [part.type, part.value]));
}
export function easternInstant(year: number, month: number, day: number, hour = 0, minute = 0) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  for (const offset of [4, 5]) {
    const instant = wall + offset * 3_600_000;
    const parts = easternDay(instant);
    if ([parts.year, parts.month, parts.day, parts.hour, parts.minute].map(Number).every(
      (value, index) => value === [year, month, day, hour, minute][index],
    )) return instant;
  }
  return NaN;
}

export const englishMonths = ["January","February","March","April","May","June","July","August","September","October","November","December"];
