"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing, CheckCircle2, EyeOff, XCircle } from "lucide-react";

import { BudgetMeter, ErrorNote, Segmented, Skeleton, Sparkline, Stat, StateBadge } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Bed, Ward } from "@/lib/types";
import { cn, num, pct } from "@/lib/utils";

export default function WardPage() {
  const { site } = useSession();
  const [filter, setFilter] = useState<"all" | "attention">("all");
  const q = useQuery({ queryKey: ["ward", site], queryFn: () => api<Ward>(`/sites/${site}/ward`) });
  if (q.error) return <div className="p-6"><ErrorNote error={q.error} /></div>;
  if (!q.data) return <WardSkeleton />;
  const w = q.data, p = w.policy, st = w.stats, shadow = p.status === "shadow";
  const occupied = w.beds.filter((b) => !b.empty);
  const alarming = occupied.filter((b) => b.state === "alarm").length, watching = occupied.filter((b) => b.state === "watch").length;
  const beds = filter === "all" ? w.beds : w.beds.filter((b) => !b.empty && b.state !== "stable");
  const septic = st.caught + st.missed;

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-6">
      {shadow ? (
        <div className="flex items-start gap-3 rounded-xl border border-info/25 bg-info/5 px-4 py-3">
          <EyeOff size={18} className="mt-0.5 shrink-0 text-info" />
          <div className="text-sm">
            <p className="font-semibold text-fg">Shadow mode. Staff at hospital {site} do not see these alerts.</p>
            <p className="text-xs text-fg-muted">
              The model was trained at hospital {p.model.slice(-1)} and runs here silently, so its alerts can be checked against what actually happened before anyone acts on them.{" "}
              <Link href="/onboarding" className="font-semibold text-accent hover:underline">Review onboarding</Link>
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Census" value={`${occupied.length}/16`} sub={`${alarming} alerting · ${watching} on watch`} />
        <div className="card col-span-2 px-4 py-3.5 lg:col-span-1">
          <p className="section-label mb-1">{shadow ? "Alerts it would fire" : "Alert burden"}</p>
          <BudgetMeter value={st.alerts_per_100bd} budget={p.budget} />
          <p className="mt-0.5 text-2xs text-fg-subtle">over {num(st.bed_days, 0)} bed-days{st.bed_days < 50 ? ", still settling" : ""}</p>
        </div>
        <Stat label="Septic, flagged in time" value={septic ? `${st.caught} of ${septic}` : "—"}
          sub={septic ? `${pct(st.caught / septic)} caught 12 h before to 3 h after onset` : "No Sepsis-3 onsets yet this run"}
          tone={septic && st.caught / septic >= 0.45 ? "ok" : undefined} />
        <Stat label="Median warning" value={st.median_lead_h == null ? "—" : `${st.median_lead_h} h`} sub="before Sepsis-3 onset, capped at 12 h" />
        <Stat label={shadow ? "Shadow alerts" : "Alerts answered"} value={shadow ? st.alerts.shadow : st.answered_share == null ? "—" : pct(st.answered_share)}
          sub={shadow ? `${num(st.bed_days, 0)} bed-days observed` : `${st.alerts.live} alerts · ${st.status.expired ?? 0} expired unanswered`}
          tone={!shadow && st.answered_share != null && st.answered_share < 0.5 ? "warn" : undefined} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-md font-semibold tracking-tight">{w.name} · {w.clock}</h2>
          <p className="text-2xs text-fg-subtle">
            Replaying real test patients from PhysioNet 2019, hour by hour. Policy v{p.version}: alarm at {pct(p.threshold_p, 1)} risk, watch at {pct(p.watch_threshold_p, 1)}.
          </p>
        </div>
        <Segmented value={filter} onChange={setFilter}
          options={[{ value: "all", label: "All beds" }, { value: "attention", label: `Needs attention (${alarming + watching})` }]} />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {beds.map((b) => <BedCard key={b.bed} b={b} thr={p.threshold_p!} watch={p.watch_threshold_p!} shadow={shadow} />)}
        {!beds.length ? <p className="col-span-full py-10 text-center text-sm text-fg-subtle">No bed is on watch or alerting right now.</p> : null}
      </div>
    </div>
  );
}

const V = [
  { k: "hr", l: "HR", c: "text-vital-hr", d: 0 }, { k: "map", l: "MAP", c: "text-vital-bp", d: 0 }, { k: "spo2", l: "SpO₂", c: "text-vital-spo2", d: 0 },
  { k: "rr", l: "RR", c: "text-vital-rr", d: 0 }, { k: "temp", l: "Temp", c: "text-vital-temp", d: 1 },
] as const;

function BedCard({ b, thr, watch, shadow }: { b: Bed; thr: number; watch: number; shadow: boolean }) {
  if (b.empty)
    return (
      <div className="flex min-h-[188px] flex-col justify-between rounded-xl border border-dashed border-border-strong/70 bg-surface/50 p-3.5">
        <p className="text-sm font-semibold text-fg-subtle">Bed {String(b.bed).padStart(2, "0")}</p>
        <p className="text-xs text-fg-subtle">Turnover. {b.next_in_h ? `Next admission in ${b.next_in_h} h.` : "No admission scheduled."}</p>
      </div>
    );
  const alarm = b.state === "alarm";
  const o = b.outcome;
  return (
    <Link href={`/patients/${b.pid}`}
      className={cn("card group flex min-h-[188px] flex-col gap-2.5 p-3.5 transition-shadow hover:shadow-lifted",
        alarm && !shadow && "border-danger/50 shadow-alarm", b.state === "watch" && "border-warn/40")}>
      <div className="flex items-center gap-2">
        <span className="text-sm font-bold tracking-tight">Bed {String(b.bed).padStart(2, "0")}</span>
        <span className="min-w-0 flex-1 truncate text-2xs text-fg-subtle">{b.sex} {b.age} · ICU hour {(b.hour ?? 0) + 1}</span>
        <StateBadge state={b.state!} shadow={shadow} />
      </div>
      <div className="flex items-end gap-3">
        <div className="shrink-0">
          <p className={cn("tnum text-2xl font-semibold leading-none tracking-tight", alarm ? "text-danger" : b.state === "watch" ? "text-warn" : "text-fg")}>{pct(b.risk, 1)}</p>
          <p className="mt-1 text-2xs text-fg-subtle">sepsis risk</p>
        </div>
        <Sparkline values={b.trend ?? []} threshold={thr} watch={watch} />
      </div>
      <div className="grid grid-cols-5 gap-1 border-t border-border pt-2">
        {V.map((v) => {
          const x = b.vitals?.[v.k];
          return (
            <div key={v.k} className="min-w-0">
              <p className={cn("text-[10px] font-semibold uppercase tracking-wide opacity-80", v.c)}>{v.l}</p>
              <p className={cn("tnum text-sm font-bold", x == null ? "text-fg-subtle" : v.c)}>{x == null ? "--" : x.toFixed(v.d)}</p>
            </div>
          );
        })}
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-1.5 text-2xs text-fg-subtle">
        <span>MEWS {b.mews}</span>
        {o ? (
          o.caught ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-ok/10 px-2 py-0.5 font-semibold text-ok">
              <CheckCircle2 size={12} /> Sepsis-3 onset · flagged {o.lead_h ? `${o.lead_h} h ahead` : "at onset"}
            </span>
          ) : (
            <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold", o.final ? "bg-danger/10 text-danger" : "bg-warn/10 text-warn")}>
              <XCircle size={12} /> Sepsis-3 onset · {o.final ? "missed" : "no alert yet"}
            </span>
          )
        ) : null}
        {b.alert?.status === "open" && !shadow ? (
          <span className="ml-auto inline-flex items-center gap-1 font-semibold text-danger"><BellRing size={12} /> Alert open</span>
        ) : null}
      </div>
    </Link>
  );
}

function WardSkeleton() {
  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-6">
      <div className="grid grid-cols-5 gap-4">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      <div className="grid grid-cols-4 gap-3">{Array.from({ length: 16 }, (_, i) => <Skeleton key={i} className="h-[188px]" />)}</div>
    </div>
  );
}
