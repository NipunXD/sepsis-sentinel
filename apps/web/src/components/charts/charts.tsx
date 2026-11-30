"use client";

import { useState } from "react";

import type { Lab } from "@/lib/types";
import { cn, pct } from "@/lib/utils";

const RED = "hsl(0 72% 51%)", AMBER = "hsl(32 95% 44%)", GREEN = "hsl(160 84% 32%)", GRID = "hsl(214 32% 91%)", INK = "hsl(215 18% 40%)";
const ACCENT = "hsl(var(--accent))";
const axisText = { fontSize: 11, fill: INK, fontFamily: "var(--font-sans)" } as const;

/** Risk over the stay so far: alarm hours shaded, thresholds dashed, onset window if it has happened. */
export function RiskTimeline({ risk, n, thresholdP, watchP, alarmHours, onset, alertHours, selected, onSelect }: {
  risk: number[]; n: number; thresholdP: number; watchP: number; alarmHours: number[]; onset: number | null;
  alertHours: number[]; selected: number; onSelect: (h: number) => void;
}) {
  const W = 760, H = 220, L = 44, R = 12, T = 12, B = 26;
  const span = Math.max(n - 1, 12);
  const ymax = Math.max(thresholdP * 2.4, ...risk) * 1.08 || 0.1;
  const X = (h: number) => L + (h / span) * (W - L - R);
  const Y = (v: number) => H - B - (Math.min(v, ymax) / ymax) * (H - T - B);
  const line = risk.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  const now = risk.length - 1;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * ymax);
  const step = span > 96 ? 24 : span > 48 ? 12 : 6;
  const hourAt = (e: React.MouseEvent<SVGRectElement>) => {
    const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    return Math.max(0, Math.min(now, Math.round(((x - L) / (W - L - R)) * span)));
  };
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? selected;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full select-none" role="img" aria-label="Sepsis risk over the ICU stay">
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={GRID} />
          <text x={L - 8} y={Y(v) + 4} textAnchor="end" style={axisText}>{(100 * v).toFixed(v && ymax < 0.1 ? 1 : 0)}%</text>
        </g>
      ))}
      {Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => i * step).map((h) => (
        <text key={h} x={X(h)} y={H - 7} textAnchor="middle" style={axisText}>{h}h</text>
      ))}
      {onset != null ? (
        <g>
          <rect x={X(Math.max(0, onset - 12))} y={T} width={X(Math.min(span, onset + 3)) - X(Math.max(0, onset - 12))} height={H - T - B} fill={GREEN} opacity="0.07" />
          <line x1={X(onset)} x2={X(onset)} y1={T} y2={H - B} stroke={GREEN} strokeWidth="1.5" strokeDasharray="5 3" />
          <text x={X(onset) + 5} y={T + 12} style={{ ...axisText, fill: GREEN, fontWeight: 600 }}>Sepsis-3 onset</text>
        </g>
      ) : null}
      {alarmHours.filter((h) => h <= now).map((h) => (
        <rect key={h} x={X(h) - (W - L - R) / span / 2} y={T} width={(W - L - R) / span} height={H - T - B} fill={RED} opacity="0.09" />
      ))}
      <line x1={L} x2={W - R} y1={Y(watchP)} y2={Y(watchP)} stroke={AMBER} strokeDasharray="4 3" />
      <line x1={L} x2={W - R} y1={Y(thresholdP)} y2={Y(thresholdP)} stroke={RED} strokeDasharray="5 3" />
      <text x={W - R} y={Y(thresholdP) - 5} textAnchor="end" style={{ ...axisText, fill: RED, fontWeight: 600 }}>alarm {pct(thresholdP, 1)}</text>
      <text x={W - R} y={Y(watchP) + 13} textAnchor="end" style={{ ...axisText, fill: AMBER, fontWeight: 600 }}>watch {pct(watchP, 1)}</text>
      <path d={`${line}L${X(now)},${H - B}L${X(0)},${H - B}Z`} fill={ACCENT} opacity="0.08" />
      <path d={line} fill="none" stroke={ACCENT} strokeWidth="2.25" strokeLinejoin="round" />
      {alertHours.map((h) => (
        <g key={h}>
          <circle cx={X(h)} cy={Y(risk[h] ?? 0)} r="5.5" fill={RED} stroke="white" strokeWidth="2" />
        </g>
      ))}
      <line x1={X(shown)} x2={X(shown)} y1={T} y2={H - B} stroke="hsl(222 47% 11%)" strokeOpacity="0.35" />
      <circle cx={X(shown)} cy={Y(risk[shown] ?? 0)} r="4.5" fill={ACCENT} stroke="white" strokeWidth="2" />
      <g transform={`translate(${Math.min(Math.max(X(shown), L + 60), W - R - 60)}, ${T})`}>
        <rect x="-58" y="0" width="116" height="22" rx="6" fill="hsl(222 47% 11%)" />
        <text x="0" y="15" textAnchor="middle" style={{ fontSize: 11.5, fill: "white", fontWeight: 600 }}>hour {shown + 1} · {pct(risk[shown], 1)}</text>
      </g>
      <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="transparent" style={{ cursor: "crosshair" }}
        onMouseMove={(e) => setHover(hourAt(e))} onMouseLeave={() => setHover(null)} onClick={(e) => onSelect(hourAt(e))} />
    </svg>
  );
}

const VITALS: { key: "hr" | "map" | "rr" | "temp" | "spo2"; label: string; unit: string; color: string; d: number }[] = [
  { key: "hr", label: "Heart rate", unit: "bpm", color: "hsl(152 62% 34%)", d: 0 },
  { key: "map", label: "MAP", unit: "mmHg", color: "hsl(0 70% 50%)", d: 0 },
  { key: "rr", label: "Resp. rate", unit: "/min", color: "hsl(38 92% 42%)", d: 0 },
  { key: "temp", label: "Temperature", unit: "°C", color: "hsl(262 52% 50%)", d: 1 },
  { key: "spo2", label: "SpO₂", unit: "%", color: "hsl(199 89% 40%)", d: 0 },
];

export function VitalsPanel({ vitals, n, selected }: { vitals: Record<string, (number | null)[]>; n: number; selected: number }) {
  const W = 760, L = 150, R = 12, H = 46;
  const span = Math.max(n - 1, 12);
  const X = (h: number) => L + (h / span) * (W - L - R);
  return (
    <div className="divide-y divide-border">
      {VITALS.map((v) => {
        const a = vitals[v.key] ?? [];
        const vals = a.filter((x): x is number => x != null);
        const lo = Math.min(...vals), hi = Math.max(...vals);
        const Y = (x: number) => H - 6 - (hi === lo ? 0.5 : (x - lo) / (hi - lo)) * (H - 14);
        let d = "", pen = false;
        a.forEach((x, i) => {
          if (x == null) { pen = false; return; }
          d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(x).toFixed(1)}`;
          pen = true;
        });
        const cur = a[Math.min(selected, a.length - 1)];
        return (
          <svg key={v.key} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={v.label}>
            <text x="0" y="18" style={{ ...axisText, fontWeight: 600, fill: v.color }}>{v.label}</text>
            <text x="0" y="38" style={{ fontSize: 17, fontWeight: 700, fill: v.color }}>
              {cur == null ? "--" : cur.toFixed(v.d)} <tspan style={{ fontSize: 11, fontWeight: 500, fill: INK }}>{v.unit}</tspan>
            </text>
            {vals.length ? (
              <>
                <text x={L - 8} y={Y(hi) + 4} textAnchor="end" style={{ ...axisText, fontSize: 10 }}>{hi.toFixed(v.d)}</text>
                <text x={L - 8} y={Y(lo) + 4} textAnchor="end" style={{ ...axisText, fontSize: 10 }}>{lo.toFixed(v.d)}</text>
                <path d={d} fill="none" stroke={v.color} strokeWidth="1.75" strokeLinejoin="round" />
              </>
            ) : <text x={L} y={28} style={axisText}>not recorded yet</text>}
            <line x1={X(selected)} x2={X(selected)} y1="2" y2={H - 2} stroke="hsl(222 47% 11%)" strokeOpacity="0.3" />
          </svg>
        );
      })}
    </div>
  );
}

export function LabsStrip({ labs, n, selected }: { labs: Lab[]; n: number; selected: number }) {
  const names = Array.from(new Set(labs.map((l) => l.label)));
  if (!names.length) return <p className="px-1 py-3 text-xs text-fg-subtle">No labs drawn yet this stay.</p>;
  const W = 760, L = 150, R = 60, RH = 24;
  const span = Math.max(n - 1, 12);
  const X = (h: number) => L + (h / span) * (W - L - R);
  return (
    <svg viewBox={`0 0 ${W} ${names.length * RH + 6}`} className="h-auto w-full" role="img" aria-label="Lab draws">
      {names.map((name, i) => {
        const ev = labs.filter((l) => l.label === name);
        const last = ev[ev.length - 1];
        return (
          <g key={name} transform={`translate(0, ${i * RH})`}>
            <line x1={L} x2={W - R} y1={RH / 2} y2={RH / 2} stroke={GRID} />
            <text x="0" y={RH / 2 + 4} style={{ ...axisText, fill: "hsl(215 22% 27%)" }}>{name}</text>
            {ev.map((l) => (
              <circle key={l.hour} cx={X(l.hour)} cy={RH / 2} r="4.5" fill="hsl(215 22% 27%)" stroke="white" strokeWidth="1.5">
                <title>{`${name} ${l.value} at hour ${l.hour + 1}`}</title>
              </circle>
            ))}
            <text x={W - R + 8} y={RH / 2 + 4} style={{ ...axisText, fontWeight: 700, fill: "hsl(222 47% 11%)" }}>{last.value}</text>
          </g>
        );
      })}
      <line x1={X(selected)} x2={X(selected)} y1="0" y2={names.length * RH} stroke="hsl(222 47% 11%)" strokeOpacity="0.3" />
    </svg>
  );
}

/** Septic patients caught vs alert burden, log x. Points mark the current and proposed operating points. */
export function TradeoffChart({ curve, points, budget }: {
  curve: { alerts_per_100bd: number; sensitivity: number }[];
  points: { alerts: number; sensitivity: number; label: string; color: string }[];
  budget?: number;
}) {
  const W = 560, H = 280, L = 44, R = 14, T = 14, B = 34;
  const X = (v: number) => L + (Math.log10(Math.max(v, 1)) / Math.log10(300)) * (W - L - R);
  const Y = (v: number) => H - B - v * (H - T - B);
  const pts = curve.filter((c) => c.alerts_per_100bd >= 1 && c.alerts_per_100bd <= 300).sort((a, b) => a.alerts_per_100bd - b.alerts_per_100bd);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${X(p.alerts_per_100bd).toFixed(1)},${Y(p.sensitivity).toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Septic patients caught against alert burden">
      {[0, 0.25, 0.5, 0.75, 1].map((v) => (
        <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={GRID} /><text x={L - 8} y={Y(v) + 4} textAnchor="end" style={axisText}>{v * 100}%</text></g>
      ))}
      {[1, 3, 10, 30, 100, 300].map((v) => (
        <g key={v}><line x1={X(v)} x2={X(v)} y1={T} y2={H - B} stroke={GRID} /><text x={X(v)} y={H - B + 16} textAnchor="middle" style={axisText}>{v}</text></g>
      ))}
      <text x={(L + W - R) / 2} y={H - 3} textAnchor="middle" style={axisText}>alerts per 100 bed-days (log scale)</text>
      {budget ? <line x1={X(budget)} x2={X(budget)} y1={T} y2={H - B} stroke="hsl(222 47% 11%)" strokeOpacity="0.5" strokeDasharray="3 3" /> : null}
      <path d={d} fill="none" stroke={ACCENT} strokeWidth="2.25" />
      {points.map((p, i) => {
        // labels of points that land on top of an earlier one step down instead of overprinting it
        const clash = points.slice(0, i).some((q) => Math.hypot(X(q.alerts) - X(p.alerts), Y(q.sensitivity) - Y(p.sensitivity)) < 14);
        return (
          <g key={p.label}>
            <circle cx={X(p.alerts)} cy={Y(p.sensitivity)} r="6.5" fill={p.color} stroke="white" strokeWidth="2.5" />
            <text x={X(p.alerts) + 10} y={Y(p.sensitivity) + (clash ? 20 : 4)} style={{ ...axisText, fontWeight: 700, fill: p.color }}>{p.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function Reliability({ series }: { series: { points: { predicted: number; observed: number }[]; color: string; label: string }[] }) {
  const W = 320, H = 260, L = 42, R = 10, T = 10, B = 32;
  const hi = Math.max(0.02, ...series.flatMap((s) => s.points.flatMap((p) => [p.predicted, p.observed]))) * 1.1;
  const X = (v: number) => L + (v / hi) * (W - L - R), Y = (v: number) => H - B - (v / hi) * (H - T - B);
  const step = hi > 0.2 ? 0.1 : hi > 0.08 ? 0.02 : 0.01;
  const ticks = Array.from({ length: Math.floor(hi / step) + 1 }, (_, i) => i * step);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Reliability diagram">
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={GRID} />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" style={axisText}>{Math.round(v * 100)}%</text>
          <text x={X(v)} y={H - B + 15} textAnchor="middle" style={axisText}>{Math.round(v * 100)}%</text>
        </g>
      ))}
      <line x1={X(0)} y1={Y(0)} x2={X(hi)} y2={Y(hi)} stroke={INK} strokeDasharray="3 3" />
      <text x={(L + W - R) / 2} y={H - 2} textAnchor="middle" style={axisText}>predicted risk</text>
      {series.map((s) => (
        <g key={s.label}>
          <path d={s.points.map((p, i) => `${i ? "L" : "M"}${X(p.predicted).toFixed(1)},${Y(p.observed).toFixed(1)}`).join("")} fill="none" stroke={s.color} strokeWidth="2" />
          {s.points.map((p, i) => <circle key={i} cx={X(p.predicted)} cy={Y(p.observed)} r="3.5" fill={s.color}><title>{`predicted ${pct(p.predicted, 1)}, observed ${pct(p.observed, 1)}`}</title></circle>)}
        </g>
      ))}
    </svg>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-fg-muted">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className={cn("inline-block w-4 border-t-2", i.dashed && "border-dashed")} style={{ borderColor: i.color }} />{i.label}
        </span>
      ))}
    </div>
  );
}

/** Horizontal bars for SHAP contributions or feature importance. */
export function BarList({ items, color = RED, format }: {
  items: { label: string; value: number; detail?: React.ReactNode }[]; color?: string; format: (v: number) => string;
}) {
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1e-9);
  return (
    <ul className="space-y-2.5">
      {items.map((i) => (
        <li key={i.label} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3 text-xs">
            <span className="min-w-0 text-fg">{i.label}{i.detail ? <span className="ml-1.5 text-fg-subtle">{i.detail}</span> : null}</span>
            <span className="tnum shrink-0 font-mono text-2xs text-fg-subtle">{format(i.value)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-sunken">
            <div className="h-full rounded-full" style={{ width: `${(Math.abs(i.value) / max) * 100}%`, background: color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
