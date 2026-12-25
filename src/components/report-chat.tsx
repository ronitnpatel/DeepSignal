"use client";

import { useRef, useState, type FormEvent } from "react";
import type { Evidence } from "@/lib/evidence";
import { ReportCitation } from "./report-citation";

export type ReportChatTarget = { chatToken: string } | { marketId: string; reportId?: string; generatedAt: string };
type Turn = { question: string; answer: string; sourceIds: string[] };

const prompts = ["What evidence would change this assessment?", "What are the biggest unknowns?"];

export function ReportChat({ target, sources }: { target: ReportChatTarget; sources: Evidence[] }) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const sourceById = new Map(sources.map(item => [item.id, item]));

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || pending.current) return;
    pending.current = true;
    setWorking(true);
    setError("");
    try {
      const response = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...target, question: text, previousQuestions: turns.slice(-3).map(turn => turn.question) }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.answer !== "string" || !Array.isArray(result.sourceIds)) {
        setError(typeof result.error === "string" ? result.error : "The answer is unavailable. Try again shortly.");
        return;
      }
      setTurns(items => [...items, { question: text, answer: result.answer, sourceIds: result.sourceIds }]);
      setQuestion("");
    } catch { setError("The request was interrupted. Try again shortly."); }
    finally { pending.current = false; setWorking(false); }
  }

  return <section className="panel detail-panel">
    <h2>Ask this report</h2>
    <p className="panel-description">Ask a follow-up about the findings, evidence, or uncertainties.</p>
    {turns.length === 0 && <div className="research-actions">
      {prompts.map(prompt => <button key={prompt} type="button" className="outline-button" disabled={working}
        onClick={() => setQuestion(prompt)}>{prompt}</button>)}
    </div>}
    {turns.length > 0 && <div className="report-qa-turns" role="log" aria-label="Report questions and answers">
      {turns.map((turn, index) => <article key={index}>
        <h3>{turn.question}</h3>
        <p className="description-text">{turn.answer}</p>
        {turn.sourceIds.includes("REPORT") && <p className="panel-description">Based on the report and market snapshot.</p>}
        {turn.sourceIds.map(id => {
          const citation = sourceById.get(id);
          return citation && <ReportCitation key={id} source={citation}/>;
        })}
      </article>)}
    </div>}
    <form className="report-qa-form" onSubmit={ask}>
      <label htmlFor="report-qa-question">Your question</label>
      <textarea id="report-qa-question" rows={2} maxLength={500} required value={question} disabled={working}
        onChange={event => setQuestion(event.target.value)}/>
      <button className="primary-button" type="submit" disabled={working || !question.trim()}>
        {working ? "Answering…" : "Ask question"}
      </button>
      {working && <p className="panel-description" role="status">Checking the report’s evidence.</p>}
      {error && <p className="panel-description" role="alert">{error}</p>}
    </form>
  </section>;
}
