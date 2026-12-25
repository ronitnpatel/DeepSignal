import type { Evidence } from "@/lib/evidence";
import { formatEasternTime } from "@/lib/display-time";

type CitationSource = Pick<Evidence, "id" | "publisher" | "title" | "excerpt"> &
  Partial<Pick<Evidence, "url" | "publishedAt" | "retrievedAt">> & { kind: string };

export function ReportCitation({ source }: { source: CitationSource }) {
  const url = source.url ? URL.parse(source.url) : null;
  const safeUrl = url && (url.protocol === "https:" || url.protocol === "http:") ? url.href : undefined;

  return <details className="report-citation">
    <summary>[{source.id}] {source.publisher} · {source.title}</summary>
    <div className="report-citation-body">
      <p className="panel-description">{source.kind}
        {source.publishedAt && <> · Published {formatEasternTime(source.publishedAt)}</>}
        {source.retrievedAt && <> · Retrieved {formatEasternTime(source.retrievedAt)}</>}
      </p>
      {source.excerpt?.trim()
        ? <p className="description-text">{source.excerpt}</p>
        : <p className="panel-description">No excerpt was saved for this source.</p>}
      {safeUrl && <a href={safeUrl} target="_blank" rel="noreferrer">Open original source</a>}
    </div>
  </details>;
}
