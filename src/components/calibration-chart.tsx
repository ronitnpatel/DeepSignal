"use client";

import { useId, useState } from "react";
import { formatEasternTime } from "@/lib/display-time";
import type { CalibrationBin } from "@/lib/evaluation";

const percent = (value: number | null) => value === null ? "—" : `${(value * 100).toFixed(1)}%`;

export function CalibrationChart({ bins }: { bins: CalibrationBin[] }) {
  const id = useId();
  const [selected, setSelected] = useState<string>();
  return <div className="calibration-list">{bins.map((bin, index) => {
    const tooltipId = `${id}-${index}`;
    const values = `${percent(bin.predicted)} predicted · ${percent(bin.observed)} observed · n=${bin.count}`;
    return <div className="calibration-row" key={bin.label}>
      <span>{bin.label}</span>
      {bin.count ? <>
        <button type="button" className="calibration-button" aria-label={`${bin.label} probability band`}
          aria-describedby={tooltipId} aria-expanded={selected === bin.label}
          onClick={() => setSelected(previous => previous === bin.label ? undefined : bin.label)}>
          <span className="calibration-track"><i style={{ width: percent(bin.observed) }}/></span>
        </button>
        <div id={tooltipId} className="chart-tooltip calibration-tooltip" role="tooltip">
          <strong>{bin.label} probability band</strong>
          <span>{values}</span>
          {bin.firstResolvedAt && <span>
            Settled <time dateTime={bin.firstResolvedAt}>{formatEasternTime(bin.firstResolvedAt)}</time>
            {bin.lastResolvedAt && bin.lastResolvedAt !== bin.firstResolvedAt && <><br/>through{" "}
              <time dateTime={bin.lastResolvedAt}>{formatEasternTime(bin.lastResolvedAt)}</time></>}
          </span>}
        </div>
      </> : <span className="calibration-track" aria-hidden="true"/>}
      <span>{bin.count ? values : "No samples"}</span>
    </div>;
  })}</div>;
}
