"use client";

import { useQuery } from "@tanstack/react-query";

import { BarList } from "@/components/charts/charts";
import { ErrorNote, Pill, Skeleton } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { num } from "@/lib/utils";

interface Disc { auroc: number; auroc_lo: number; auroc_hi: number; auprc: number }
interface ModelInfo {
  id: string; kind: string; trained_at: string; served: boolean; home: Disc; away: Disc; ece_raw: number; ece_isotonic: number;
  deployed: { site: string; status: string; version: number }[]; trees?: number; features: number | string; note?: string;
  importance?: { label: string; gain: number }[];
}

export default function ModelsPage() {
  const q = useQuery({ queryKey: ["models"], queryFn: () => api<ModelInfo[]>("/models") });
  if (q.error) return <div className="p-6"><ErrorNote error={q.error} /></div>;
  if (!q.data) return <div className="space-y-4 p-6"><Skeleton className="h-64" /><Skeleton className="h-80" /></div>;
  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-6">
      <section className="card">
        <div className="card-header"><h2 className="card-title">Model registry</h2><span className="text-2xs text-fg-subtle">hourly AUROC with 95% patient-bootstrap CI · test patients</span></div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="border-b border-border text-left text-2xs uppercase tracking-wider text-fg-subtle">
              {["Model", "Trained at", "Inputs", "AUROC at home", "AUROC at the other hospital", "AUPRC home / away", "ECE raw → isotonic", "Serving", "Deployed"].map((h) => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}
            </tr></thead>
            <tbody className="tnum divide-y divide-border">
              {q.data.map((m) => (
                <tr key={m.id} className="align-top">
                  <td className="px-4 py-3"><p className="font-mono font-semibold">{m.id}</p><p className="text-2xs text-fg-subtle">{m.kind}{m.trees ? ` · ${m.trees} trees` : ""}</p></td>
                  <td className="px-4 py-3">Hospital {m.trained_at}</td>
                  <td className="px-4 py-3 text-fg-muted">{typeof m.features === "number" ? `${m.features} causal features` : m.features}</td>
                  <td className="px-4 py-3"><span className="font-semibold">{num(m.home.auroc, 3)}</span> <span className="text-2xs text-fg-subtle">{num(m.home.auroc_lo, 3)}–{num(m.home.auroc_hi, 3)}</span></td>
                  <td className="px-4 py-3"><span className="font-semibold">{num(m.away.auroc, 3)}</span> <span className="text-2xs text-danger">−{num(m.home.auroc - m.away.auroc, 3)}</span></td>
                  <td className="px-4 py-3">{num(m.home.auprc, 3)} / {num(m.away.auprc, 3)}</td>
                  <td className="px-4 py-3">{num(m.ece_raw, 3)} → <span className="font-semibold text-ok">{num(m.ece_isotonic, 4)}</span></td>
                  <td className="px-4 py-3">{m.served ? <Pill status="live">served live</Pill> : <Pill status="tracked">offline challenger</Pill>}</td>
                  <td className="px-4 py-3">{m.deployed.length ? <div className="flex flex-wrap gap-1">{m.deployed.map((d) => <Pill key={d.site} status={d.status}>{d.site} · v{d.version}</Pill>)}</div> : <span className="text-fg-subtle">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-border px-4 py-2.5 text-2xs text-fg-subtle">
          Both families are trained with class weighting, so raw scores are not probabilities; isotonic regression fitted on held-out calibration patients makes them so. The GRU is evaluated offline only, because LightGBM gives exact per-hour SHAP explanations and ranks better on this data.
        </p>
      </section>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {q.data.filter((m) => m.importance).map((m) => (
          <section key={m.id} className="card">
            <div className="card-header"><h2 className="card-title">What {m.id} leans on</h2><span className="text-2xs text-fg-subtle">share of total split gain, top 12 of {m.features}</span></div>
            <div className="p-4">
              <BarList color="hsl(var(--accent))" items={m.importance!.map((i) => ({ label: i.label, value: i.gain }))} format={(v) => `${(100 * v).toFixed(1)}%`} />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
