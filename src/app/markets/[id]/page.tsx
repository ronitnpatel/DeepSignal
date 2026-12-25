import { redirect } from "next/navigation";
import { liveMarketHref } from "@/lib/markets";

export default async function MarketDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(/^\d+$/.test(id) ? liveMarketHref(id) : "/markets");
}
