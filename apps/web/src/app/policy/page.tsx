"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ShieldCheck, X } from "lucide-react";

import { Legend, TradeoffChart } from "@/components/charts/charts";
import { ErrorNote, Pill, Segmented, Skeleton } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Policy, Projected } from "@/lib/types";
import { ago, cn, num, pct } from "@/lib/utils";

type Fit = "home" | "local";
const BUDGETS = [5, 10, 15, 20, 30, 40, 60];
const NS = [50, 100, 250, 500, 1000, 0];

export default function PolicyPage() {
  const { site, can, user } = useSession();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["policies", site], queryFn: () => api<Policy[]>(`/sites/${site}/policies`) });
  const current = list.data?.find((p) => p.status === "live" || p.status === "shadow");

  const [model, setModel] = useState("lgbm_A");
  const [budget, setBudget] = useState(20);
  const [watchX, setWatchX] = useState(3);
  const [fit, setFit] = useState<Fit>("home");
  const [n, setN] = useState(0);
  const [note, setNote] = useState("");
  const [target, setTarget] = useState<"live" | "shadow">("live");
  useEffect(() => {
    if (!current) return;
    setModel(current.model);
    setBudget(current.budget);
    setWatchX(current.watch_x);
    setFit(current.fit_site === site ? "local" : "home");
    setN(current.fit_n ?? 0);
    setTarget(current.status === "shadow" ? "shadow" : "live");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.version, site]);

  const body = { model, budget, watch_x: watchX, fit_site: fit === "home" ? model.slice(-1) : site, fit_n: fit === "local" && n ? n : null, target_status: target, note };
  const [debounced, setDebounced] = useState(body);
  const key = JSON.stringify({ ...body, note: "", target_status: "" });
  useEffect(() => {
    const t = setTimeout(() => setDebounced(body), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const preview = useQuery({
    queryKey: ["preview", site, JSON.stringify({ ...debounced, note: "", target_status: "" })],
    queryFn: () => api<{ threshold_p: number; watch_threshold_p: number; projected: Projected }>(`/sites/${site}/policy/preview`, { json: debounced }),
    placeholderData: (prev) => prev,
  });
  const curve = useQuery({ queryKey: ["tradeoff", site, model], queryFn: () => api<{ alerts_per_100bd: number; sensitivity: number }[]>(`/sites/${site}/tradeoff?model=${model}`) });
  const refresh = () => ["policies", "sites", "ward", "onboarding"].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
  const propose = useMutation({ mutationFn: () => api<Policy>(`/sites/${site}/policy/propose`, { json: body }), onSuccess: () => { setNote(""); refresh(); } });
  const decide = useMutation({ mutationFn: ({ v, ok }: { v: number; ok: boolean }) => api(`/sites/${site}/policy/${v}/${ok ? "approve" : "reject"}`, { method: "POST" }), onSuccess: refresh });

  if (list.error) return <div className="p-6"><ErrorNote error={list.error} /></div>;
  if (!current) return <div className="space-y-4 p-6"><Skeleton className="h-40" /><Skeleton className="h-80" /></div>;
  const pending = list.data!.filter((p) => p.status === "proposed");
  const pr = preview.data?.projected, cu = current.projected;

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-6">
      {pending.length ? (
        <section className="card border-warn/40">
          <div className="card-header"><h2 className="card-title">Waiting for sign-off</h2><span className="text-2xs text-fg-subtle">A proposal goes into force only when a different person approves it.</span></div>
          <ul className="divide-y divide-border">
            {pending.map((p) => (
              <li key={p.version} className="flex flex-wrap items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">v{p.version} · budget {p.budget} · {modelName(p.model)} · threshold fitted on {fitText(p, site)} · becomes {p.target_status}</p>
                  <p className="text-2xs text-fg-subtle">Proposed by {p.created_by} {ago(p.created_at)}{p.note ? ` · “${p.note}”` : ""}</p>
                  <p className="mt-1 text-xs text-fg-muted">Projected: {num(p.projected.alerts_per_100bd, 1)} alerts per 100 bed-days, {pct(p.projected.sensitivity)} of septic patients caught ({p.projected.measured_on}).</p>
                </div>
                {can("approve") && p.created_by !== user?.name ? (
                  <div className="flex gap-1.5">
                    <button className="btn btn-primary" disabled={decide.isPending} onClick={() => decide.mutate({ v: p.version, ok: true })}><Check size={13} /> Approve</button>
                    <button className="btn btn-danger" disabled={decide.isPending} onClick={() => decide.mutate({ v: p.version, ok: false })}><X size={13} /> Reject</button>
                  </div>
                ) : <span className="text-2xs text-fg-subtle">{p.created_by === user?.name ? "You proposed this; someone else must approve it" : "Needs the unit medical lead"}</span>}
              </li>
            ))}
          </ul>
          {decide.error ? <div className="px-4 pb-3"><ErrorNote error={decide.error} /></div> : null}
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[400px_minmax(0,1fr)]">
        <section className="card">
          <div className="card-header"><h2 className="card-title">Change the policy</h2><Pill status={current.status}>v{current.version} {current.status}</Pill></div>
          <div className="space-y-5 p-4">
            <Field label="Alarm budget" hint="Alerts per 100 bed-days the unit agrees to act on.">
              <div className="flex items-center gap-3">
                <input type="range" min={0} max={BUDGETS.length - 1} value={Math.max(0, BUDGETS.indexOf(budget))} onChange={(e) => setBudget(BUDGETS[+e.target.value])} className="flex-1 accent-[hsl(var(--accent))]" aria-label="Alarm budget" />
                <span className="tnum w-10 text-right text-lg font-semibold">{budget}</span>
              </div>
              <p className="text-2xs text-fg-subtle">≈ {(budget / 100).toFixed(2)} alerts per nurse per 12 h shift at 1 nurse : 2 beds · {(budget * 0.16).toFixed(1)} a day across 16 beds</p>
            </Field>
            <Field label="Watch band" hint="Hours below the alarm but inside a larger budget get a watch flag, not an alarm.">
              <Segmented value={watchX} onChange={setWatchX} options={[2, 3, 4].map((x) => ({ value: x, label: `${x}× budget` }))} />
            </Field>
            <Field label="Model">
              <Segmented value={model} onChange={setModel} options={[{ value: "lgbm_A", label: "Trained at A" }, { value: "lgbm_B", label: "Trained at B" }]} />
            </Field>
            <Field label="Fit threshold and calibration on" hint={`Labelled patients from the model's own hospital, or from hospital ${site}.`}>
              {model.slice(-1) === site ? <p className="text-2xs font-medium text-fg-muted">Hospital {site}, where this model was trained.</p> : (
                <Segmented value={fit} onChange={setFit} options={[{ value: "home", label: `Hospital ${model.slice(-1)} (model's own)` }, { value: "local", label: `Hospital ${site} (local)` }]} />
              )}
              {fit === "local" || model.slice(-1) === site ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {NS.map((x) => (
                    <button key={x} type="button" onClick={() => setN(x)} className={cn("h-7 rounded-md border px-2 text-2xs font-semibold", n === x ? "border-accent bg-accent-muted text-accent" : "border-border text-fg-subtle hover:text-fg")}>
                      {x ? `${x} patients` : "All ~4,000"}
                    </button>
                  ))}
                </div>
              ) : null}
            </Field>
            <div className="space-y-2 border-t border-border pt-4">
              <Field label="Once approved, run it">
                <Segmented value={target} onChange={setTarget} options={[{ value: "live", label: "Live, alerts to staff" }, { value: "shadow", label: "Shadow, silent" }]} />
              </Field>
              <textarea className="input h-16 w-full py-2" placeholder="Why this change? (shown to the approver)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button className="btn btn-primary w-full" disabled={!can("propose") || propose.isPending} onClick={() => propose.mutate()}>
                <ShieldCheck size={14} /> {propose.isPending ? "Fitting…" : "Propose for sign-off"}
              </button>
              {!can("propose") ? <p className="text-2xs text-fg-subtle">Only clinical informatics can propose a policy. Switch user at the bottom left.</p> : null}
              <ErrorNote error={propose.error} />
            </div>
          </div>
        </section>

        <div className="min-w-0 space-y-5">
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">What this change would do</h2>
              <span className="text-2xs text-fg-subtle">{preview.isFetching ? "Fitting…" : pr?.measured_on}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b border-border text-left text-2xs uppercase tracking-wider text-fg-subtle">
                  <th className="px-4 py-2 font-semibold">Projected</th><th className="px-4 py-2 text-right font-semibold">Now (v{current.version})</th><th className="px-4 py-2 text-right font-semibold">Proposed</th><th className="px-4 py-2 text-right font-semibold">Change</th>
                </tr></thead>
                <tbody className="tnum divide-y divide-border">
                  <Row label="Alerts per 100 bed-days" a={cu.alerts_per_100bd} b={pr?.alerts_per_100bd} f={(v) => num(v, 1)} budget={budget} lowerBetter />
                  <Row label="Septic patients caught" a={cu.sensitivity} b={pr?.sensitivity} f={(v) => pct(v)} />
                  <Row label="Median warning before onset" a={cu.median_lead_h} b={pr?.median_lead_h} f={(v) => `${num(v, 0)} h`} />
                  <Row label="Alerts per patient caught" a={cu.nna} b={pr?.nna} f={(v) => num(v, 1)} lowerBetter />
                  <Row label="Extra septic patients on watch" a={cu.watch_extra_sensitivity} b={pr?.watch_extra_sensitivity} f={(v) => pct(v)} />
                  <Row label="Alarm threshold (risk)" a={current.threshold_p ?? null} b={preview.data?.threshold_p} f={(v) => pct(v, 1)} neutral />
                  <Row label="Calibration error (ECE)" a={cu.ece} b={pr?.ece} f={(v) => num(v, 4)} lowerBetter />
                  <tr><td className="px-4 py-2.5 text-fg-muted">Calibration method</td><td className="px-4 py-2.5 text-right capitalize">{cu.calibration ?? "isotonic"}</td><td className="px-4 py-2.5 text-right font-semibold capitalize">{pr?.calibration ?? "—"}</td><td /></tr>
                </tbody>
              </table>
            </div>
            <ErrorNote error={preview.error} />
          </section>
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Every budget, and what it buys</h2>
              <Legend items={[{ label: `${modelName(model)} on hospital ${site}'s calibration patients`, color: "hsl(var(--accent))" }]} />
            </div>
            <div className="p-3">
              {curve.data ? (
                <TradeoffChart curve={curve.data} budget={budget} points={[
                  { alerts: cu.alerts_per_100bd, sensitivity: cu.sensitivity, label: `now v${current.version}`, color: "hsl(215 18% 40%)" },
                  ...(pr ? [{ alerts: pr.alerts_per_100bd, sensitivity: pr.sensitivity, label: "proposed", color: "hsl(0 72% 51%)" }] : []),
                ]} />
              ) : <Skeleton className="h-64" />}
            </div>
            <p className="border-t border-border px-4 py-2.5 text-2xs text-fg-subtle">Each point on the curve is one threshold. Moving right means more alerts; moving up means more septic patients flagged in the 12 h before onset.</p>
          </section>
        </div>
      </div>

      <section className="card">
        <div className="card-header"><h2 className="card-title">Version history</h2></div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="border-b border-border text-left text-2xs uppercase tracking-wider text-fg-subtle">
              {["Version", "Status", "Model", "Budget", "Fitted on", "Alerts / 100 bd", "Caught", "Proposed by", "Approved by", "Note"].map((h) => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}
            </tr></thead>
            <tbody className="tnum divide-y divide-border">
              {list.data!.map((p) => (
                <tr key={p.version}>
                  <td className="px-4 py-2.5 font-semibold">v{p.version}</td>
                  <td className="px-4 py-2.5"><Pill status={p.status} /></td>
                  <td className="px-4 py-2.5">{modelName(p.model)}</td>
                  <td className="px-4 py-2.5">{p.budget}</td>
                  <td className="px-4 py-2.5">{fitText(p, site)}</td>
                  <td className="px-4 py-2.5">{num(p.projected.alerts_per_100bd, 1)}</td>
                  <td className="px-4 py-2.5">{pct(p.projected.sensitivity)}</td>
                  <td className="px-4 py-2.5">{p.created_by}</td>
                  <td className="px-4 py-2.5">{p.approved_by ?? "—"}</td>
                  <td className="max-w-[320px] truncate px-4 py-2.5 text-fg-subtle" title={p.note}>{p.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

const modelName = (m: string) => m.replace("lgbm_", "LightGBM-");
const fitText = (p: Policy, site: string) => `${p.fit_site === site ? "local" : "home"} · hospital ${p.fit_site}${p.fit_n ? `, ${p.fit_n} patients` : ""}`;

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold">{label}</p>
      {hint ? <p className="-mt-1 text-2xs text-fg-subtle">{hint}</p> : null}
      {children}
    </div>
  );
}

function Row({ label, a, b, f, lowerBetter, neutral, budget }: {
  label: string; a: number | null; b: number | null | undefined; f: (v: number) => string; lowerBetter?: boolean; neutral?: boolean; budget?: number;
}) {
  const d = a != null && b != null ? b - a : null;
  const good = d == null || Math.abs(d) < 1e-9 || neutral ? null : (d < 0) === !!lowerBetter;
  const over = budget != null && b != null && b > budget * 1.15;
  return (
    <tr>
      <td className="px-4 py-2.5 text-fg-muted">{label}</td>
      <td className="px-4 py-2.5 text-right">{a == null ? "—" : f(a)}</td>
      <td className={cn("px-4 py-2.5 text-right font-semibold", over && "text-danger")}>{b == null ? "—" : f(b)}{over ? " · over budget" : ""}</td>
      <td className={cn("px-4 py-2.5 text-right", good === true && "text-ok", good === false && "text-danger", good === null && "text-fg-subtle")}>
        {d == null || Math.abs(d) < 1e-9 ? "—" : `${d > 0 ? "+" : "−"}${f(Math.abs(d)).replace(/^\+/, "")}`}
      </td>
    </tr>
  );
}
