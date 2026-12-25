import { getReport } from "../../../lib/report-store";
import { errorResponse } from "../../../lib/api-response";
import { GroqProvider } from "../../../lib/llm-provider";
import { researchMode } from "../../../lib/market-research";
import { takePublicResearchSlot } from "../../../lib/public-research-quota";
import { answerReportQuestion, readReportChatToken, reportQuestionHistoryLimit, reportQuestionLimit, savedReportChatContext } from "../../../lib/report-chat";

export const runtime = "nodejs";
export const maxDuration = 150;

const maxBodySize = 65_536;

async function limitedJson(request: Request) {
  if (!request.body || Number(request.headers.get("content-length")) > maxBodySize) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBodySize) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; }
}

export async function POST(request: Request) {
  const originHeader = request.headers.get("origin");
  const origin = originHeader && URL.parse(originHeader);
  const host = request.headers.get("host");
  const mode = researchMode(host);
  if (!origin || origin.origin !== originHeader || origin.host !== host ||
    request.headers.get("sec-fetch-site") === "cross-site" ||
    (mode === "public" && origin.origin !== process.env.PUBLIC_RESEARCH_ORIGIN)) {
    return errorResponse("Open DeepSignal directly to ask about a report.", 403);
  }
  const key = process.env.GROQ_API_KEY;
  if (!mode || !key) return errorResponse("Report Q&A is temporarily unavailable.", 503);

  const body = await limitedJson(request);
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  const previousQuestions = body?.previousQuestions ?? [];
  if (!question || question.length > reportQuestionLimit || !Array.isArray(previousQuestions) ||
    previousQuestions.length > reportQuestionHistoryLimit ||
    !previousQuestions.every(text => typeof text === "string" && text.length <= reportQuestionLimit)) {
    return errorResponse("Enter a question of up to 500 characters.", 400);
  }

  let context;
  if (body.chatToken !== undefined) {
    if (typeof body.chatToken !== "string") return errorResponse("Invalid report.", 400);
    context = readReportChatToken(body.chatToken);
    if (!context) return errorResponse("This live report session expired or is invalid. Generate a fresh report to ask again.", 409);
  } else {
    if (typeof body.marketId !== "string" || !/^\d{1,30}$/.test(body.marketId) ||
      (body.reportId !== undefined && (typeof body.reportId !== "string" || !/^[1-9]\d{0,18}$/.test(body.reportId)))) {
      return errorResponse("Choose a report first.", 400);
    }
    try {
      const report = await getReport(body.marketId, body.reportId);
      if (!report) return errorResponse("This report is no longer available.", 404);
      if (body.generatedAt !== undefined && body.generatedAt !== report.generatedAt) {
        return errorResponse("This report has been updated. Reload it to ask a question.", 409);
      }
      context = savedReportChatContext(report);
    } catch { return errorResponse("Saved reports are temporarily unavailable.", 503); }
  }

  if (mode === "public") {
    try {
      if (!await takePublicResearchSlot()) return errorResponse("DeepSignal has reached its public AI limit for today.", 429);
    } catch { return errorResponse("Report Q&A is temporarily unavailable.", 503); }
  }

  try {
    const answer = await answerReportQuestion(new GroqProvider(key), context, question, previousQuestions);
    return Response.json({ ...answer, source: "Research report", generatedAt: context.generatedAt },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "Groq quota or rate limit reached") {
      return errorResponse("The AI provider reached its rate limit. Try again shortly.", 429);
    }
    return errorResponse("An answer could not be generated. Try again shortly.", 502);
  }
}
