import { notFound } from "next/navigation";
import { CrossMarketPage } from "@/components/cross-market-page";

export default async function CrossMarketTab({ params }: { params: Promise<{ view: string }> }) {
  const { view } = await params;
  if (view !== "hunter" && view !== "agent") notFound();
  return <CrossMarketPage view={view}/>;
}
