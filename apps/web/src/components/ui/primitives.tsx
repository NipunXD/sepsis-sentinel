"use client";

import { AlertTriangle, Check, Eye, Minus } from "lucide-react";

import type { BedState } from "@/lib/types";
import { cn } from "@/lib/utils";

export function StateBadge({ state, shadow = false, className }: { state: BedState; shadow?: boolean; className?: string }) {
  if (state === "alarm")
    return (
      <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-2xs font-semibold",
        shadow ? "bg-danger/10 text-danger ring-1 ring-inset ring-danger/30" : "bg-danger text-white", className)}>
        <span className={cn("h-1.5 w-1.5 rounded-full", shadow ? "bg-danger" : "animate-pulse-dot bg-white")} aria-hidden />
        {shadow ? "Would alert" : "Sepsis alert"}
      </span>
    );
  if (state === "watch")
    return (
      <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full bg-warn/10 px-2 text-2xs font-semibold text-warn ring-1 ring-inset ring-warn/30", className)}>
        <Eye size={12} aria-hidden /> Watch
      </span>
    );
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-2xs font-medium text-fg-subtle ring-1 ring-inset ring-border", className)}>
      <span className="h-1.5 w-1.5 rounded-full bg-ok" aria-hidden /> Stable
    </span>
  );
}

const PILL: Record<string, string> = {
  live: "bg-ok/10 text-ok ring-ok/25",
  shadow: "bg-info/10 text-info ring-info/25",
  proposed: "bg-warn/10 text-warn ring-warn/30",
  rejected: "bg-danger/10 text-danger ring-danger/25",
  superseded: "bg-surface-raised text-fg-subtle ring-border",
  open: "bg-danger/10 text-danger ring-danger/25",
  acknowledged: "bg-accent-muted text-accent ring-accent/25",
  escalated: "bg-ok/10 text-ok ring-ok/25",
  dismissed: "bg-surface-raised text-fg-muted ring-border",
  expired: "bg-warn/10 text-warn ring-warn/30",
  passing: "bg-ok/10 text-ok ring-ok/25",
  failing: "bg-danger/10 text-danger ring-danger/25",
  tracked: "bg-surface-raised text-fg-subtle ring-border",
};

export function Pill({ status, children, className }: { status: string; children?: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-full px-2 text-2xs font-semibold capitalize ring-1 ring-inset", PILL[status] ?? PILL.tracked, className)}>
      {status === "passing" ? <Check size={12} /> : status === "failing" ? <AlertTriangle size={12} /> : null}
      {children ?? status}
    </span>
  );
}

export function Stat({ label, value, sub, tone, className }: {
  label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "ok" | "warn" | "danger"; className?: string;
}) {
  return (
    <div className={cn("card px-4 py-3.5", className)}>
      <p className="section-label">{label}</p>
      <p className={cn("tnum mt-1 text-2xl font-semibold tracking-tight",
        tone === "ok" && "text-ok", tone === "warn" && "text-warn", tone === "danger" && "text-danger")}>{value}</p>
      {sub ? <p className="mt-0.5 text-2xs text-fg-subtle">{sub}</p> : null}
    </div>
  );
}

/** Alert burden against the budget. Over 115% is red, under 75% is amber, otherwise green. */
export function BudgetMeter({ value, budget, label = "alerts / 100 bed-days" }: { value: number; budget: number; label?: string }) {
  const ratio = budget ? value / budget : 0;
  const tone = ratio > 1.15 ? "bg-danger" : ratio < 0.75 ? "bg-warn" : "bg-ok";
  const scale = Math.max(budget * 2, value * 1.1, 1);
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="tnum text-xl font-semibold tracking-tight">{value.toFixed(1)}</span>
        <span className="text-2xs text-fg-subtle">{label} · budget {budget}</span>
      </div>
      <div className="relative h-2 overflow-hidden rounded-full bg-surface-sunken">
        <div className={cn("absolute inset-y-0 left-0 rounded-full transition-[width] duration-500", tone)} style={{ width: `${Math.min(100, (value / scale) * 100)}%` }} />
        <div className="absolute inset-y-[-2px] w-0.5 bg-fg" style={{ left: `${(budget / scale) * 100}%` }} title={`budget ${budget}`} />
      </div>
      <p className="text-2xs text-fg-subtle">
        {ratio > 1.15 ? `Over budget ×${ratio.toFixed(1)}` : ratio < 0.75 ? `Under budget, ${Math.round(ratio * 100)}% used` : "Within budget"}
      </p>
    </div>
  );
}

export function Sparkline({ values, threshold, watch, className }: { values: number[]; threshold?: number; watch?: number; className?: string }) {
  const w = 120, h = 32;
  const max = Math.max(0.1, (threshold ?? 0) * 2.2, ...values);
  const n = Math.max(values.length, 24);
  const X = (i: number) => ((i + n - values.length) / (n - 1)) * w;
  const Y = (v: number) => h - 1 - (Math.min(v, max) / max) * (h - 3);
  const line = values.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  const area = values.length ? `${line}L${X(values.length - 1).toFixed(1)},${h}L${X(0).toFixed(1)},${h}Z` : "";
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={cn("h-8 w-full", className)} aria-hidden>
      {watch != null ? <line x1="0" x2={w} y1={Y(watch)} y2={Y(watch)} stroke="hsl(32 95% 44%)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" strokeWidth="1" /> : null}
      {threshold != null ? <line x1="0" x2={w} y1={Y(threshold)} y2={Y(threshold)} stroke="hsl(0 72% 51%)" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" strokeWidth="1" /> : null}
      <path d={area} fill="hsl(var(--accent) / 0.10)" />
      <path d={line} fill="none" stroke="hsl(var(--accent))" strokeWidth="1.75" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, size = "sm" }: {
  value: T; options: { value: T; label: React.ReactNode; disabled?: boolean; title?: string }[]; onChange: (v: T) => void; size?: "sm" | "xs";
}) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-surface-raised p-0.5">
      {options.map((o) => (
        <button key={String(o.value)} type="button" disabled={o.disabled} title={o.title} onClick={() => onChange(o.value)}
          className={cn("rounded-md font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40",
            size === "sm" ? "h-7 px-2.5 text-xs" : "h-6 px-2 text-2xs",
            o.value === value ? "bg-surface text-fg shadow-xs" : "text-fg-subtle hover:text-fg")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ title, children, icon }: { title: string; children?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon ?? <Minus className="text-fg-subtle" />}
      <p className="text-sm font-semibold">{title}</p>
      {children ? <p className="max-w-md text-xs text-fg-subtle">{children}</p> : null}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">
      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      <span>{error instanceof Error ? error.message : String(error)}</span>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton", className)} />;
}

export function KV({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-xs">
      <span className="text-fg-subtle">{k}</span>
      <span className="tnum text-right font-medium text-fg">{v}</span>
    </div>
  );
}
