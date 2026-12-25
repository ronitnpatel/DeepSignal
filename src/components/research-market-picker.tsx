"use client";

import { useState } from "react";
import { LiveResearchAction } from "./live-research-action";

type MarketChoice = { id: string; question: string; slug?: string };

export function ResearchMarketPicker({ markets }: { markets: MarketChoice[] }) {
  const [selected, setSelected] = useState("");
  const market = markets.find(option => option.id === selected);

  return <>
    <section className="panel detail-panel">
      <h2><label htmlFor="research-market">Choose a market</label></h2>
      <select id="research-market" className="full-select" value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Choose an open Polymarket market</option>
        {markets.map(option => <option key={option.id} value={option.id}>{option.question}</option>)}
      </select>
    </section>
    {market && <LiveResearchAction key={market.id} marketId={market.id} slug={market.slug}/>}
  </>;
}
