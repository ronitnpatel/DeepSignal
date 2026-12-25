import { Overview } from "@/components/overview";
import { getMarketDashboard } from "@/lib/market-dashboard";

export const revalidate = 60;

export default async function Home() {
  return <Overview dashboard={await getMarketDashboard()}/>;
}
