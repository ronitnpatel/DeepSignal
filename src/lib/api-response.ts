export function errorResponse(message: string, status: number) {
  return Response.json({ error: message }, { status });
}
export function pageSize(value: string | null): number | null {
  if (value === null) return 25;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
}
