"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, Minus, X } from "lucide-react";

import { ErrorNote, Pill, Skeleton, Stat } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import type { Suite } from "@/lib/types";
import { cn, fmtMetric } from "@/lib/utils";

export default function EvaluationPage() {
  const q = useQuery({ queryKey: ["evaluation"], queryFn: () => api<Suite[]>("/evaluation"), staleTime: 5000 });
  if (q.error) return <div className="p-6"><ErrorNote error={q.error} /></div>;
  if (!q.data) return <div className="grid grid-cols-2 gap-5 p-6">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-80" />)}</div>;
  const metrics = q.data.flatMap((s) => s.metrics);
  const gated = metrics.filter((m) => m.pass !== null);
  const failing = gated.filter((m) => !m.pass);
  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Suites" value={failing.length ? `${q.data.filter((s) => s.status === "failing").length} failing` : "All pass"} tone={failing.length ? "danger" : "ok"} sub={`${q.data.length} measured`} />
        <Stat label="Gated checks" value={gated.length} sub={`${metrics.length - gated.length} more tracked without a threshold`} />
        <Stat label="Checks failing" value={failing.length} sub={failing.length ? failing.map((m) => m.label).join(" · ") : "none"} tone={failing.length ? "danger" : undefined} />
        <Stat label="Test patients" value="8,069" sub="4,068 at A · 4,001 at B, never trained or tuned on" />
      </div>
      <p className="max-w-5xl text-xs leading-relaxed text-fg-muted">
        Every number comes from patients the models never saw, and every gated metric is shown beside the threshold it had to clear. Offline suites come from <code className="rounded bg-surface-sunken px-1 font-mono">ml/evaluate.py</code> on the PhysioNet 2019 test split; the live suite measures the wards running right now.
      </p>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {q.data.map((s) => (
          <section key={s.name} className="card">
            <div className="border-b border-border px-4 py-3">
              <div className="flex items-center gap-2"><h2 className="card-title">{s.name}</h2><Pill status={s.status} /></div>
              <p className="mt-0.5 text-xs text-fg-subtle">{s.about}</p>
            </div>
            <ul className="divide-y divide-border">
              {s.metrics.map((m) => (
                <li key={m.label} className="grid grid-cols-[minmax(0,1fr)_88px_76px_20px] items-center gap-3 px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="text-fg">{m.label}</p>
                    {m.note ? <p className="text-2xs text-fg-subtle">{m.note}</p> : null}
                  </div>
                  <span className="tnum text-right text-sm font-semibold">{fmtMetric(m.value, m.fmt)}</span>
                  <span className="tnum text-right text-2xs text-fg-subtle">{m.threshold == null ? "tracked" : `${m.op} ${fmtMetric(m.threshold, m.fmt)}`}</span>
                  <span className={cn("flex justify-end", m.pass === true && "text-ok", m.pass === false && "text-danger", m.pass === null && "text-fg-subtle")}>
                    {m.pass === true ? <Check size={15} /> : m.pass === false ? <X size={15} /> : <Minus size={15} />}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
