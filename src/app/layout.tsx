import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Shell } from "@/components/shell";

export const metadata: Metadata = {
  title: "DeepSignal | Prediction Market Intelligence",
  description: "Explore real Polymarket movements, cited research, and tracked forecasts.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><Shell>{children}</Shell></body></html>;
}
