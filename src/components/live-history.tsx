"use client";

import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatEasternTime } from "@/lib/display-time";
import type { PricePoint } from "@/lib/market-provider";

const width = 600;
const height = 180;
const probability = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });

function prepareHistory(points: PricePoint[]) {
  const samples = points.map(point => ({ ...point, time: Date.parse(point.timestamp) }))
    .filter(point => Number.isFinite(point.time) && Number.isFinite(point.value) && point.value >= 0 && point.value <= 1)
    .sort((a, b) => a.time - b.time);
  const start = samples[0]?.time ?? 0;
  const end = samples.at(-1)?.time ?? start;
  const low = Math.max(0, Math.min(1, ...samples.map(point => point.value)) - .01);
  const high = Math.min(1, Math.max(0, ...samples.map(point => point.value)) + .01);
  const positions = samples.map(point => ({
    ...point,
    x: start === end ? width / 2 : (point.time - start) / (end - start) * width,
    y: height - (point.value - low) / (high - low) * height,
  }));
  const line = positions.map(({ x, y }, index) => `${index ? "L" : "M"}${x},${y}`).join(" ");
  return { start, end, low, high, positions, line };
}

function nearestPoint(points: { x: number }[], x: number) {
  let first = 0;
  let last = points.length - 1;
  while (first < last) {
    const mid = Math.floor((first + last) / 2);
    if (points[mid].x < x) first = mid + 1;
    else last = mid;
  }
  const previous = first - 1;
  return previous >= 0 && x - points[previous].x <= points[first].x - x ? previous : first;
}

export function LiveHistory({ points, label = "YES price · Past 24 hours" }: { points: PricePoint[]; label?: string }) {
  const helpId = useId();
  const { start, end, low, high, positions, line } = useMemo(() => prepareHistory(points), [points]);
  const [selection, setSelection] = useState<{ index: number; keyboard: boolean }>();
  const active = selection ? positions[Math.min(selection.index, positions.length - 1)] : undefined;
  const marker = active ?? (positions.length === 1 ? positions[0] : undefined);

  if (!positions.length) return <p className="panel-description">Price history is unavailable for this window.</p>;

  function inspectPointer(event: PointerEvent<HTMLDivElement>) {
    const plot = event.currentTarget.getBoundingClientRect();
    if (plot.width <= 0) return;
    const index = nearestPoint(positions, (event.clientX - plot.left) / plot.width * width);
    setSelection(previous => previous?.index === index && !previous.keyboard ? previous : { index, keyboard: false });
  }

  function inspectKey(event: KeyboardEvent<HTMLDivElement>) {
    const latest = positions.length - 1;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight": {
        const step = event.key === "ArrowLeft" ? -1 : 1;
        setSelection(previous => ({
          index: Math.max(0, Math.min(latest, Math.min(previous?.index ?? latest, latest) + step)),
          keyboard: true,
        }));
        break;
      }
      case "Home": setSelection({ index: 0, keyboard: true }); break;
      case "End": setSelection({ index: latest, keyboard: true }); break;
      case "Escape": setSelection(undefined); break;
      default: return;
    }
    event.preventDefault();
  }

  return <div className="chart">
    <div className="chart-toolbar"><span className="chart-label"><i/> {label}</span></div>
    <span id={helpId} className="chart-screen-reader">Use the arrow keys to inspect prices. Home and End jump to the first and last observation.</span>
    <div className="chart-plot">
      <div className="chart-y" aria-hidden="true">{Array.from({ length: 5 }, (_, index) =>
        <span key={index}>{Math.round((high - (high - low) * index / 4) * 100)}%</span>)}</div>
      <div className="chart-interaction" tabIndex={0} role="group" aria-label={label} aria-describedby={helpId}
        onPointerMove={inspectPointer} onPointerDown={inspectPointer}
        onPointerLeave={event => { if (event.pointerType !== "touch") setSelection(undefined); }}
        onPointerCancel={() => setSelection(undefined)}
        onFocus={event => {
          if (event.currentTarget.matches(":focus-visible")) setSelection({ index: positions.length - 1, keyboard: true });
        }}
        onBlur={() => setSelection(undefined)} onKeyDown={inspectKey}>
        <svg className="plot-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => <line key={index} x1="0" x2={width}
            y1={index * height / 4} y2={index * height / 4} stroke="#e5eae8" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/>)}
          <path d={line} fill="none" stroke="#138c78" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
          {active && <line x1={active.x} x2={active.x} y1="0" y2={height} className="chart-guide" vectorEffect="non-scaling-stroke"/>}
        </svg>
        {marker && <span className="chart-marker" aria-hidden="true"
          style={{ left: `${marker.x / width * 100}%`, top: `${marker.y / height * 100}%` }}/>}
        {active && <div className="chart-tooltip chart-price-tooltip" aria-hidden="true"
          style={{ left: `clamp(0px, calc(${active.x / width * 100}% - 6rem), calc(100% - 12rem))` }}>
          <strong>{probability.format(active.value)} YES</strong>
          <time dateTime={active.timestamp}>{formatEasternTime(active.time)}</time>
        </div>}
        <span className="chart-screen-reader" role="status">
          {active && selection?.keyboard ? `${probability.format(active.value)} YES, ${formatEasternTime(active.time)}` : ""}
        </span>
      </div>
    </div>
    <div className="chart-x">
      <span>{formatEasternTime(start)}</span>
      {end !== start && <span>{formatEasternTime(end)}</span>}
    </div>
  </div>;
}
