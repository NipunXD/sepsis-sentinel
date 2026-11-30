"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CheckCircle2, Info } from "lucide-react";

import { Legend, Reliability } from "@/components/charts/charts";
import { ErrorNote, KV, Pill, Skeleton } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Policy, Projected, WardStats } from "@/lib/types";
import { cn, num, pct } from "@/lib/utils";

interface StudyRow { n: number; "alerts@20 median": number; "alerts@20 p10": number; "alerts@20 p90": number; "ECE isotonic": number; "sens@20": number }
interface Onboarding {
  site: string; home: string; model: string; transferred: boolean; policy: Policy;
  discrimination: Record<"home" | "here", { auroc: number; auprc: number; prevalence: number }>;
  calibration: { ece_current: number; ece_local: number; judged_on: number; current: { predicted: number; observed: number }[]; local: { predicted: number; observed: number }[] };
  study: StudyRow[]; recommended_n: number | null; shadow: WardStats | null; local_patients_available: number;
}

export default function OnboardingPage() {
  const { site, can } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["onboarding", site], queryFn: () => api<Onboarding>(`/sites/${site}/onboarding`), staleTime: 10000 });
  const [n, setN] = useState<number | null>(null);
  const d = q.data;
  const chosen = n ?? d?.recommended_n ?? 250;
  const body = d ? { model: d.model, budget: d.policy.budget, watch_x: d.policy.watch_x, fit_site: site, fit_n: chosen >= 4000 ? null : chosen, target_status: "live",
    note: `Go live at hospital ${site} after re-fitting threshold and calibration on ${chosen} local labelled patients.` } : null;
  const preview = useQuery({
    queryKey: ["preview", site, "onboard", chosen, d?.model], enabled: !!d,
    queryFn: () => api<{ threshold_p: number; projected: Projected }>(`/sites/${site}/policy/preview`, { json: body }),
  });
  const propose = useMutation({ mutationFn: () => api<Policy>(`/sites/${site}/policy/propose`, { json: body }), onSuccess: () => void qc.invalidateQueries() });

  if (q.error) return <div className="p-6"><ErrorNote error={q.error} /></div>;
  if (!d) return <div className="space-y-4 p-6"><Skeleton className="h-24" /><div className="grid grid-cols-3 gap-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-72" />)}</div></div>;

  const p = d.policy, drift = p.projected.alerts_per_100bd / p.budget;
  const aurocDrop = d.discrimination.home.auroc - d.discrimination.here.auroc;
  const fittedHere = p.fit_site === site;
  const step = p.status === "shadow" ? 1 : fittedHere ? 4 : 3;

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-6">
      <section className="card px-5 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-md font-semibold tracking-tight">{d.transferred ? `Bringing a hospital ${d.home} model to hospital ${site}` : `This model was developed at hospital ${site}`}</h2>
          <Pill status={p.status}>v{p.version} {p.status}</Pill>
        </div>
        <p className="mt-1 max-w-4xl text-xs text-fg-muted">
          {d.transferred
            ? `A score built at one hospital tends to misbehave at the next. Two different things break: how well it ranks patients, and whether its threshold still fits the alarm budget. The second is cheap to fix with a few hundred labelled local patients; the first is not. This page measures both on hospital ${site}'s own labelled patients before staff see a single alert.`
            : "The report below is shown for reference: it compares the model at its own hospital, so both columns describe the same population."}
        </p>
        <ol className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
          {["Run silently in shadow mode", "Measure what transfers", "Re-fit on local patients", "Clinical sign-off, then live"].map((t, i) => {
            const state = i + 1 < step || (step === 4 && p.status === "live") ? "done" : i + 1 === step ? "now" : "next";
            return (
              <li key={t} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold",
                state === "done" && "border-ok/30 bg-ok/5 text-ok", state === "now" && "border-accent/40 bg-accent-muted text-accent", state === "next" && "border-border text-fg-subtle")}>
                {state === "done" ? <CheckCircle2 size={14} /> : <span className="tnum flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px]">{i + 1}</span>}
                {t}
              </li>
            );
          })}
        </ol>
        {p.status === "live" && !fittedHere && d.transferred ? (
          <p className="mt-3 flex items-center gap-2 text-xs font-semibold text-warn"><AlertTriangle size={14} /> Live with a threshold fitted at hospital {p.fit_site}. Its alert rate here is not what the budget says.</p>
        ) : null}
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="card">
          <div className="card-header"><h2 className="card-title">1 · Does it still rank patients?</h2></div>
          <div className="space-y-4 p-4">
            {(["auroc", "auprc"] as const).map((k) => (
              <div key={k} className="space-y-1.5">
                <p className="section-label">{k === "auroc" ? "AUROC" : "AUPRC"}</p>
                {(["home", "here"] as const).map((w) => (
                  <div key={w} className="flex items-center gap-3 text-xs">
                    <span className="w-28 shrink-0 text-fg-muted">{w === "home" ? `Hospital ${d.home} (home)` : `Hospital ${site} (here)`}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-sunken">
                      <div className={cn("h-full rounded-full", w === "home" ? "bg-fg-subtle" : "bg-accent")} style={{ width: `${(d.discrimination[w][k] / (k === "auroc" ? 1 : 0.15)) * 100}%` }} />
                    </div>
                    <span className="tnum w-12 text-right font-semibold">{d.discrimination[w][k].toFixed(3)}</span>
                  </div>
                ))}
              </div>
            ))}
            <Verdict ok={aurocDrop < 0.03} text={aurocDrop < 0.03
              ? "Ranking holds up here. Whatever goes wrong at this hospital is fixable by re-fitting."
              : `AUROC drops by ${aurocDrop.toFixed(3)}. Re-fitting will bring the alert rate back to budget but will not recover this: consider a model trained on local data.`} />
            <p className="text-2xs text-fg-subtle">Septic hours: {pct(d.discrimination.home.prevalence, 1)} at {d.home}, {pct(d.discrimination.here.prevalence, 1)} here. Measured on each hospital&apos;s calibration patients.</p>
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h2 className="card-title">2 · Does the threshold still fit the budget?</h2></div>
          <div className="space-y-4 p-4">
            <div>
              <p className="section-label">Alerts per 100 bed-days under v{p.version}</p>
              <p className={cn("tnum mt-1 text-3xl font-semibold tracking-tight", Math.abs(drift - 1) > 0.25 ? "text-danger" : "text-ok")}>{num(p.projected.alerts_per_100bd, 1)}</p>
              <p className="text-2xs text-fg-subtle">budget {p.budget} · {drift >= 1 ? `×${drift.toFixed(1)} the budget` : `${Math.round(drift * 100)}% of the budget`} · {p.projected.measured_on}</p>
            </div>
            <KV k="Septic patients caught" v={pct(p.projected.sensitivity)} />
            <KV k="Alarm threshold" v={pct(p.threshold_p, 1)} />
            <KV k="Threshold fitted on" v={`hospital ${p.fit_site}${p.fit_n ? `, ${p.fit_n} patients` : ""}`} />
            <Verdict ok={Math.abs(drift - 1) <= 0.25} text={Math.abs(drift - 1) <= 0.25 ? "The alert rate is within 25% of the budget." : drift < 1
              ? "The ward would go quiet: fewer alerts than agreed, and septic patients missed that the budget could have paid for."
              : "The ward would be flooded: more alerts than staff agreed to read."} />
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h2 className="card-title">3 · Does 5% still mean 5%?</h2></div>
          <div className="space-y-3 p-4">
            <Legend items={[{ label: `Calibrated at ${p.fit_site} (in force)`, color: "hsl(32 95% 44%)" }, { label: `Recalibrated on ${site}`, color: "hsl(var(--accent))" }]} />
            <Reliability series={[{ points: d.calibration.current, color: "hsl(32 95% 44%)", label: "current" }, { points: d.calibration.local, color: "hsl(var(--accent))", label: "local" }]} />
            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="rounded-lg bg-surface-raised py-2"><p className="tnum text-md font-semibold">{d.calibration.ece_current.toFixed(4)}</p><p className="text-2xs text-fg-subtle">ECE in force</p></div>
              <div className="rounded-lg bg-surface-raised py-2"><p className="tnum text-md font-semibold text-accent">{d.calibration.ece_local.toFixed(4)}</p><p className="text-2xs text-fg-subtle">ECE recalibrated</p></div>
            </div>
            <Verdict ok={d.calibration.ece_current <= 1.5 * d.calibration.ece_local + 0.002} text={d.calibration.ece_current <= 1.5 * d.calibration.ece_local + 0.002
              ? "Printed risks still mean what they say here. The fix this hospital needs is the threshold, not the calibration."
              : `Printed risks have drifted: error ${d.calibration.ece_current.toFixed(4)} against ${d.calibration.ece_local.toFixed(4)} after local recalibration.`} />
            <p className="text-2xs text-fg-subtle">Recalibration fitted on half of {site}&apos;s labelled patients and judged on the other {d.calibration.judged_on.toLocaleString()}.</p>
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">How many labelled local patients does re-fitting need?</h2>
            <span className="text-2xs text-fg-subtle">20 random draws per size · budget 20</span>
          </div>
          <div className="p-4">
            {d.study.length ? (
              <>
                <StudyChart rows={d.study} chosen={chosen} recommended={d.recommended_n} onPick={setN} />
                <p className="mt-2 text-2xs text-fg-subtle">Each bar is the 10th–90th percentile of the alert rate on {site}&apos;s test patients after fitting the threshold on that many randomly drawn {site} patients; the dot is the median. Click a size to preview it.</p>
              </>
            ) : <p className="text-xs text-fg-subtle">No transfer study for a model at its own hospital.</p>}
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h2 className="card-title">Re-fit on {chosen >= 4000 ? "all" : chosen} local patients</h2>{d.recommended_n === chosen ? <Pill status="passing">recommended</Pill> : null}</div>
          <div className="space-y-1 p-4">
            {preview.data ? (
              <>
                <KV k="Alerts per 100 bed-days" v={<span className={Math.abs(preview.data.projected.alerts_per_100bd / p.budget - 1) <= 0.25 ? "text-ok" : "text-danger"}>{num(preview.data.projected.alerts_per_100bd, 1)} (budget {p.budget})</span>} />
                <KV k="Septic patients caught" v={pct(preview.data.projected.sensitivity)} />
                <KV k="Median warning" v={`${num(preview.data.projected.median_lead_h, 0)} h`} />
                <KV k="Calibration error" v={preview.data.projected.ece.toFixed(4)} />
                <KV k="Alarm threshold" v={pct(preview.data.threshold_p, 1)} />
                <p className="pb-2 pt-1 text-2xs text-fg-subtle">{preview.data.projected.measured_on}</p>
              </>
            ) : <Skeleton className="h-40" />}
            {shadowStats(d.shadow)}
            <button className="btn btn-primary mt-2 w-full" disabled={!can("propose") || propose.isPending || !preview.data} onClick={() => propose.mutate()}>
              Propose go-live for sign-off <ArrowRight size={14} />
            </button>
            {!can("propose") ? <p className="text-2xs text-fg-subtle">Only clinical informatics can propose. The unit medical lead then approves it on <Link href="/policy" className="font-semibold text-accent">Alarm policy</Link>.</p> : null}
            {propose.data ? <p className="flex items-center gap-1.5 text-xs font-semibold text-ok"><CheckCircle2 size={14} /> v{propose.data.version} proposed. Approve it on <Link href="/policy" className="underline">Alarm policy</Link>.</p> : null}
            <ErrorNote error={propose.error} />
          </div>
        </section>
      </div>
    </div>
  );
}

function shadowStats(s: WardStats | null) {
  if (!s) return null;
  const total = s.caught + s.missed;
  return (
    <div className="my-2 rounded-lg border border-info/25 bg-info/5 p-3 text-xs">
      <p className="mb-1 flex items-center gap-1.5 font-semibold text-info"><Info size={13} /> Shadow mode so far</p>
      <p className="text-fg-muted">{s.alerts.shadow} silent alerts over {s.bed_days.toFixed(0)} bed-days ({s.alerts_per_100bd.toFixed(1)} per 100). {total ? `${s.caught} of ${total} septic patients would have been flagged in time.` : "No Sepsis-3 onsets yet."}</p>
    </div>
  );
}

function Verdict({ ok, text }: { ok: boolean; text: string }) {
  return (
    <p className={cn("flex items-start gap-2 rounded-lg px-3 py-2 text-xs", ok ? "bg-ok/5 text-ok" : "bg-danger/5 text-danger")}>
      {ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}<span className="text-fg-muted">{text}</span>
    </p>
  );
}

function StudyChart({ rows, chosen, recommended, onPick }: { rows: StudyRow[]; chosen: number; recommended: number | null; onPick: (n: number) => void }) {
  const W = 640, RH = 30, L = 92, R = 70, max = Math.max(45, ...rows.map((r) => r["alerts@20 p90"])) * 1.05;
  const X = (v: number) => L + (v / max) * (W - L - R);
  const H = rows.length * RH + 30;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Alert rate after re-fitting, by number of local patients">
      <rect x={X(15)} y="0" width={X(25) - X(15)} height={rows.length * RH} fill="hsl(160 84% 32%)" opacity="0.07" />
      <line x1={X(20)} x2={X(20)} y1="0" y2={rows.length * RH} stroke="hsl(222 47% 11%)" strokeOpacity="0.5" strokeDasharray="3 3" />
      {[0, 10, 20, 30, 40].filter((v) => v < max).map((v) => <text key={v} x={X(v)} y={rows.length * RH + 16} textAnchor="middle" style={{ fontSize: 11, fill: "hsl(215 18% 40%)" }}>{v}</text>)}
      <text x={X(20)} y={H - 1} textAnchor="middle" style={{ fontSize: 11, fill: "hsl(215 18% 40%)" }}>alerts per 100 bed-days · budget 20 ± 25% shaded</text>
      {rows.map((r, i) => {
        const y = i * RH + RH / 2, on = r.n === chosen, rec = r.n === recommended;
        return (
          <g key={r.n} onClick={() => onPick(r.n)} style={{ cursor: "pointer" }}>
            <rect x="0" y={i * RH} width={W} height={RH} fill={on ? "hsl(var(--accent) / 0.07)" : "transparent"} />
            <text x="4" y={y + 4} style={{ fontSize: 12, fontWeight: on ? 700 : 500, fill: "hsl(222 47% 11%)" }}>{r.n >= 4000 ? "all" : r.n} {rec ? "★" : ""}</text>
            <line x1={X(r["alerts@20 p10"])} x2={X(r["alerts@20 p90"])} y1={y} y2={y} stroke={on ? "hsl(var(--accent))" : "hsl(215 18% 60%)"} strokeWidth="6" strokeLinecap="round" />
            <circle cx={X(r["alerts@20 median"])} cy={y} r="4.5" fill="white" stroke={on ? "hsl(var(--accent))" : "hsl(215 18% 40%)"} strokeWidth="2" />
            <text x={W - R + 8} y={y + 4} style={{ fontSize: 11, fill: "hsl(215 18% 40%)" }}>ECE {r["ECE isotonic"].toFixed(3)}</text>
          </g>
        );
      })}
    </svg>
  );
}
