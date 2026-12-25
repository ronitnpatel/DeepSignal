"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { ResearchReport } from "@/lib/research-graph";
import { ResearchReportView } from "./research-report-view";

export function LiveResearchAction({ marketId, slug, hasReport = false, unavailable }: {
  marketId: string; slug?: string; hasReport?: boolean; unavailable?: string;
}) {
  const router = useRouter();
  const [result, setResult] = useState<{ report: ResearchReport; chatToken?: string } | null>(null);
  const report = result?.report;
  const pending = useRef(false);
  const [state, setState] = useState<"idle" | "running" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const reportHref = "/reports/" + marketId;

  async function generate() {
    if (pending.current) return;
    pending.current = true;
    setError(null);
    setState("running");
    try {
      const response = await fetch("/api/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marketId, slug, generate: true }),
      });
      const payload = await response.json();
      if (!response.ok || payload?.status !== "generated") {
        setError(typeof payload?.error === "string" ? payload.error : "Could not generate a report. Try again shortly.");
        setState("idle");
        return;
      }
      if (payload.saved) {
        setState("saved");
        router.push(reportHref);
      } else {
        setResult({ report: payload.data, chatToken: typeof payload.chatToken === "string" ? payload.chatToken : undefined });
        setState("idle");
      }
    } catch {
      setError("The research request was interrupted. Try again shortly.");
      setState("idle");
    } finally { pending.current = false; }
  }

  return <>
    <section className="panel detail-panel">
      <h2>Research this market</h2>
      <p className="panel-description">{unavailable ?? "Review the resolution rules, source excerpts and what could affect the outcome."}</p>
      <div className="research-actions">
        {!unavailable && <button className="primary-button" type="button" disabled={state !== "idle"} onClick={generate}>
          {state === "running" ? "Generating report…" : state === "saved" ? "Report saved" : (hasReport || report) ? "Generate updated report" : "Generate cited report"}
        </button>}
        {(hasReport || state === "saved") &&
          <Link className="outline-button" href={reportHref} prefetch={false}>Open saved report</Link>}
        {unavailable && <Link className="outline-button" href="/research">Browse saved research</Link>}
      </div>
      {state === "running" && <p className="panel-description" role="status">DeepSignal is gathering sources and checking citations.</p>}
      {state === "saved" && <p className="panel-description" role="status">Opening the saved report.</p>}
      {report && state === "idle" && !error && <p className="panel-description" role="status">Live report ready below.</p>}
      {error && <p className="panel-description" role="alert">{error}</p>}
    </section>
    {report && <ResearchReportView key={report.generatedAt} report={report} saved={false}
      chat={result?.chatToken ? { chatToken: result.chatToken } : undefined}/>}
  </>;
}
