const easternFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
  timeZoneName: "short",
});

export function formatEasternTime(timestamp: string | number): string {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? easternFormatter.format(date) : "Time unavailable";
}