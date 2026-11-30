"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { API } from "@/lib/api";
import type { Site } from "@/lib/types";

/** One SSE connection per ward. Every tick refreshes whatever on screen depends on ward time. */
export function useWardStream(site: Site, onAlerts?: (ids: number[]) => void) {
  const qc = useQueryClient();
  useEffect(() => {
    const es = new EventSource(`${API}/api/sites/${site}/stream`);
    es.onmessage = (e) => {
      const msg = JSON.parse(e.data) as { alerts?: number[] };
      if (msg.alerts?.length) onAlerts?.(msg.alerts);
      for (const key of [["ward", site], ["sites"], ["alerts", site], ["patient"], ["onboarding", site], ["evaluation"]])
        void qc.invalidateQueries({ queryKey: key });
    };
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site, qc]);
}
