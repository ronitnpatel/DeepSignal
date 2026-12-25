import Link from "next/link";
import { headers } from "next/headers";
import { researchMode } from "@/lib/market-research";
import { notFound } from "next/navigation";
import { getReport } from "@/lib/report-store";
import { premierLeagueEstimateMethod } from "@/lib/premier-league-forecast";
import { ResearchReportView } from "@/components/research-report-view";

export const dynamic = "force-dynamic";
export default async function ReportPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ reportId?: string | string[]; model?: string | string[] }>;
}) {
  const { id } = await params;
  const { reportId, model } = await searchParams;
  if (Array.isArray(reportId)) notFound();
  let report;
  try { report = await getReport(id, reportId); }
  catch { return <section className="panel detail-panel"><h1>Research report unavailable</h1>
    <p className="panel-description">The published report feed is temporarily unavailable.</p>
    <Link className="back-link" href="/research">Browse research</Link></section>; }
  if (!report) notFound();
  const backHref = reportId
    ? { pathname: "/performance", query: model === premierLeagueEstimateMethod ? { model } : {} }
    : "/research";
  const mode = researchMode((await headers()).get("host"));
  return <>
    <Link className="back-link" href={backHref}>{reportId ? "← Forecast performance" : "← Research workspace"}</Link>
    <ResearchReportView report={report} saved chat={mode ? { marketId: id, reportId, generatedAt: report.generatedAt } : undefined}/>
  </>;
}
