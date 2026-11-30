"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Copy, FileText, Sparkles } from "lucide-react";

import { BarList, LabsStrip, Legend, RiskTimeline, VitalsPanel } from "@/components/charts/charts";
import { driverValue } from "@/components/ui/DriverChip";
import { ErrorNote, KV, Pill, Skeleton, StateBadge } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import type { Explanation, Patient } from "@/lib/types";
import { pct } from "@/lib/utils";

export default function PatientPage({ params }: { params: Promise<{ pid: string }> }) {
  const { pid } = use(params);
  const q = useQuery({ queryKey: ["patient", pid], queryFn: () => api<Patient>(`/patients/${pid}`) });
  const [picked, setPicked] = useState<number | null>(null);
  const hour = q.data ? Math.min(picked ?? q.data.hour, q.data.hour) : 0;
  const ex = useQuery({
    queryKey: ["patient", pid, "explain", hour], enabled: !!q.data,
    queryFn: () => api<Explanation>(`/patients/${pid}/explain?hour=${hour}`),
  });

  if (q.error) return <div className="space-y-3 p-6"><BackLink /><ErrorNote error={q.error} /></div>;
  if (!q.data) return <div className="space-y-4 p-6"><Skeleton className="h-20" /><Skeleton className="h-72" /></div>;
  const p = q.data, pol = p.policy, shadow = pol.status === "shadow";

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-6">
      <BackLink />
      <div className="card flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4">
        <div>
          <p className="section-label">Bed {String(p.bed).padStart(2, "0")} · hospital {p.site}</p>
          <p className="mt-0.5 text-xl font-semibold tracking-tight">{p.sex === "M" ? "Male" : "Female"}, {p.age}</p>
        </div>
        <Field label="ICU hour" value={`${p.hour + 1}${p.discharged ? " (discharged)" : ""}`} />
        <Field label="Risk now" value={<span className={p.state === "alarm" ? "text-danger" : p.state === "watch" ? "text-warn" : ""}>{pct(p.risk[p.hour], 1)}</span>} />
        <Field label="MEWS" value={p.vitals.mews[p.hour]} />
        <Field label="Admitted" value={p.admitted_clock} />
        <Field label="Record" value={`#${p.pid}`} />
        <div className="ml-auto"><StateBadge state={p.state} shadow={shadow} /></div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Sepsis risk this stay</h2>
              <Legend items={[{ label: "risk", color: "hsl(var(--accent))" }, { label: "alarm threshold", color: "hsl(0 72% 51%)", dashed: true },
                { label: "watch threshold", color: "hsl(32 95% 44%)", dashed: true }, ...(p.onset != null ? [{ label: "Sepsis-3 onset", color: "hsl(160 84% 32%)", dashed: true }] : [])]} />
            </div>
            <div className="px-3 pb-2 pt-3">
              <RiskTimeline risk={p.risk} n={p.n} thresholdP={pol.threshold_p!} watchP={pol.watch_threshold_p!} alarmHours={p.alarm_hours}
                onset={p.onset} alertHours={p.alerts.map((a) => a.stay_hour)} selected={hour} onSelect={setPicked} />
            </div>
            <p className="border-t border-border px-4 py-2.5 text-2xs text-fg-subtle">
              Calibrated probability that this hour falls in the Sepsis-3 label window. Red bands are hours in alarm, red dots are alerts. Click any hour to see why the model scored it that way.
              {p.onset != null ? " The green band is 12 h before to 3 h after onset, where an alert counts as a catch. Onset is a retrospective label shown only once it has happened." : ""}
            </p>
          </section>
          <section className="card">
            <div className="card-header"><h2 className="card-title">Vital signs</h2><span className="text-2xs text-fg-subtle">values at hour {hour + 1}, last observation carried forward</span></div>
            <div className="px-4 py-2"><VitalsPanel vitals={p.vitals} n={p.n} selected={hour} /></div>
          </section>
          <section className="card">
            <div className="card-header"><h2 className="card-title">Labs drawn</h2><span className="text-2xs text-fg-subtle">each dot is a sample; the latest value is on the right</span></div>
            <div className="px-4 py-3"><LabsStrip labs={p.labs} n={p.n} selected={hour} /></div>
          </section>
        </div>

        <div className="space-y-5">
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Why the score is {pct(ex.data?.risk ?? p.risk[hour], 1)} at hour {hour + 1}</h2>
              {picked != null && picked !== p.hour ? <button className="btn btn-ghost h-6 px-2 text-2xs" onClick={() => setPicked(null)}>Latest hour</button> : null}
            </div>
            <div className="space-y-4 p-4">
              {ex.error ? <ErrorNote error={ex.error} /> : !ex.data ? <Skeleton className="h-40" /> : (
                <>
                  <div>
                    <p className="section-label mb-2">Pushing risk up</p>
                    {ex.data.up.length ? (
                      <BarList items={ex.data.up.map((d) => ({ label: d.label, value: d.contribution, detail: `= ${driverValue(d)}` }))} format={(v) => `+${v.toFixed(2)}`} />
                    ) : <p className="text-xs text-fg-subtle">Nothing is pushing the score up this hour.</p>}
                  </div>
                  {ex.data.down.length ? (
                    <div>
                      <p className="section-label mb-2">Holding it down</p>
                      <BarList color="hsl(160 84% 32%)" items={ex.data.down.map((d) => ({ label: d.label, value: d.contribution, detail: `= ${driverValue(d)}` }))} format={(v) => v.toFixed(2)} />
                    </div>
                  ) : null}
                  {ex.data.up.some((d) => d.feature === "ICULOS") ? (
                    <p className="rounded-lg bg-warn/5 px-3 py-2 text-2xs leading-relaxed text-warn">
                      Hours in ICU is partly a dataset artefact: in PhysioNet 2019, septic stays end shortly after onset, so stay length carries label information a live ICU would not have.
                    </p>
                  ) : null}
                  <p className="text-2xs leading-relaxed text-fg-subtle">
                    SHAP values from the served LightGBM ({ex.data.model.replace("lgbm_", "trained at ")}), in log-odds. Timing features matter here: a lab gets ordered when someone is already worried, so &quot;measured this hour&quot; and &quot;hours since measured&quot; carry signal of their own.
                  </p>
                </>
              )}
            </div>
          </section>
          <Handoff pid={p.pid} />
          <section className="card">
            <div className="card-header"><h2 className="card-title">Alerts this stay</h2><span className="text-2xs text-fg-subtle">{p.alerts.length}</span></div>
            {p.alerts.length ? (
              <ul className="divide-y divide-border">
                {p.alerts.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <span>Hour {a.stay_hour + 1} · risk {pct(a.risk, 1)}{a.shadow ? " · shadow" : ""}</span>
                    <span className="flex items-center gap-2 text-2xs text-fg-subtle">{a.actor ?? ""}<Pill status={a.status} /></span>
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-4 text-xs text-fg-subtle">No alert has fired for this patient.</p>}
            {p.alerts.some((a) => a.status === "open" && !a.shadow) ? (
              <div className="border-t border-border px-4 py-2.5"><Link href="/alerts" className="text-xs font-semibold text-accent hover:underline">Respond in the alert inbox</Link></div>
            ) : null}
          </section>
          <section className="card p-4">
            <p className="section-label mb-1">Policy in force</p>
            <KV k="Version" v={`v${pol.version} · ${pol.status}`} />
            <KV k="Model" v={pol.model.replace("lgbm_", "LightGBM, trained at ")} />
            <KV k="Alarm / watch" v={`${pct(pol.threshold_p, 1)} / ${pct(pol.watch_threshold_p, 1)}`} />
            <KV k="Budget" v={`${pol.budget} alerts per 100 bed-days`} />
          </section>
        </div>
      </div>
    </div>
  );
}

function Handoff({ pid }: { pid: number }) {
  const m = useMutation({ mutationFn: () => api<{ note: string; source: string; facts: string }>(`/patients/${pid}/handoff`, { method: "POST" }) });
  const [showFacts, setShowFacts] = useState(false);
  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">Handoff note</h2>
        <button className="btn btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>
          <Sparkles size={13} /> {m.isPending ? "Writing…" : m.data ? "Rewrite" : "Write SBAR"}
        </button>
      </div>
      <div className="space-y-3 p-4">
        {m.isPending ? (
          <div className="space-y-2">
            <p className="text-xs text-fg-subtle">Writing on the local model. Nothing leaves this machine.</p>
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-4" />)}
          </div>
        ) : m.data ? (
          <>
            <div className="whitespace-pre-wrap rounded-lg bg-surface-raised p-3 text-xs leading-relaxed">{m.data.note.replace(/\*\*/g, "")}</div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Pill status={m.data.source.startsWith("template") ? "tracked" : "live"} className="normal-case">{m.data.source}</Pill>
              <div className="flex gap-1.5">
                <button className="btn btn-ghost h-7 px-2 text-2xs" onClick={() => setShowFacts((v) => !v)}><FileText size={12} /> {showFacts ? "Hide" : "Show"} source facts</button>
                <button className="btn btn-ghost h-7 px-2 text-2xs" onClick={() => navigator.clipboard?.writeText(m.data!.note).catch(() => {})}><Copy size={12} /> Copy</button>
              </div>
            </div>
            {showFacts ? <pre className="whitespace-pre-wrap rounded-lg border border-border p-3 font-mono text-2xs text-fg-muted">{m.data.facts}</pre> : null}
          </>
        ) : (
          <p className="text-xs text-fg-subtle">
            A Situation, Background, Assessment, Recommendation note for shift handover, written by Qwen3 running locally in LM Studio from this chart and nothing else. Every fact it was given is shown alongside.
          </p>
        )}
        {m.error ? <ErrorNote error={m.error} /> : null}
      </div>
    </section>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="section-label">{label}</p>
      <p className="tnum mt-0.5 text-md font-semibold">{value}</p>
    </div>
  );
}

function BackLink() {
  return <Link href="/ward" className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-subtle hover:text-fg"><ArrowLeft size={14} /> Back to ward</Link>;
}
