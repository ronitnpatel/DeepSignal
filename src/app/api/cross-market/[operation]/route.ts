import { errorResponse } from "@/lib/api-response";

export const runtime = "nodejs";
export const maxDuration = 40;

const maxBodySize = 4096;

async function readBody(request: Request) {
  if (!request.body || Number(request.headers.get("content-length")) > maxBodySize) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodySize) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch {
    return null;
  }
}

async function forward(operation: string, body?: string) {
  const token = process.env.CROSS_MARKET_SERVICE_TOKEN;
  const address = process.env.CROSS_MARKET_SERVICE_URL;
  const base = address ? URL.parse(address) : null;
  if (!base || base.hostname !== "127.0.0.1" || base.protocol !== "http:" || !token) {
    return errorResponse("The Cross-Market service is unavailable.", 503);
  }

  try {
    const upstream = await fetch(new URL("/" + operation, base), {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Accept: "application/json",
        ...(token && { Authorization: "Bearer " + token }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(body === undefined ? 23_000 : 35_000),
    });
    if (upstream.status === 401) return errorResponse("The Cross-Market service is unavailable.", 503);
    return Response.json(await upstream.json(), {
      status: upstream.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return errorResponse("The Cross-Market service could not be reached. Try again shortly.", 503);
  }
}

type RouteContext = { params: Promise<{ operation: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const { operation } = await params;
  if (operation !== "markets" && operation !== "hunter") return errorResponse("Unknown Cross-Market endpoint.", 404);
  return forward(operation);
}

export async function POST(request: Request, { params }: RouteContext) {
  const { operation } = await params;
  if (operation !== "ask" && operation !== "explain") return errorResponse("Unknown Cross-Market endpoint.", 404);

  const originHeader = request.headers.get("origin");
  const origin = originHeader && URL.parse(originHeader);
  const configuredOrigin = process.env.PUBLIC_RESEARCH_ORIGIN;
  if (!origin || origin.origin !== originHeader || origin.host !== request.headers.get("host")
    || request.headers.get("sec-fetch-site") === "cross-site"
    || (process.env.VERCEL === "1" && configuredOrigin && origin.origin !== configuredOrigin)) {
    return errorResponse("Open DeepSignal directly to use the Cross-Market agent.", 403);
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return errorResponse("Send a JSON request.", 415);
  }

  const body = await readBody(request);
  if (!body || typeof body !== "object") return errorResponse("Invalid Cross-Market request.", 400);
  if (operation === "ask") {
    const question = "question" in body && typeof body.question === "string" ? body.question.trim() : "";
    if (!question || question.length > 400) return errorResponse("Enter a question of up to 400 characters.", 400);
    return forward(operation, JSON.stringify({ question }));
  }

  const marketId = "marketId" in body && typeof body.marketId === "string" ? body.marketId : "";
  if (!/^(NFL|NBA):[A-Z0-9-]{1,55}$/.test(marketId)) return errorResponse("Choose a valid matchup.", 400);
  return forward(operation, JSON.stringify({ marketId }));
}
