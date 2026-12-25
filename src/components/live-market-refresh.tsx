"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";

export function LiveMarketRefresh() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (pending) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        startTransition(() => router.refresh());
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [pending, router, startTransition]);

  return <p className="panel-description">Checks for updates about once a minute while this tab is visible.</p>;
}