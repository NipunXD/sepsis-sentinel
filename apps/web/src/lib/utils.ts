import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

export const pct = (v: number | null | undefined, d = 0) => (v == null || !isFinite(v) ? "—" : `${(100 * v).toFixed(d)}%`);
export const num = (v: number | null | undefined, d = 0) => (v == null || !isFinite(v) ? "—" : v.toFixed(d));
export const clock = (t: number) => `Day ${Math.floor(t / 24) + 1} · ${String(((t % 24) + 24) % 24).padStart(2, "0")}:00`;

export function ago(ts: number) {
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function initials(name: string) {
  const p = name.replace(/^Dr\.\s*/, "").split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] ?? "") + (p[p.length - 1]?.[0] ?? "")).toUpperCase();
}

export function fmtMetric(v: number, fmt: string) {
  if (fmt === "pct") return pct(v, 1);
  const d = Number(fmt.replace("f", ""));
  return num(v, isNaN(d) ? 2 : d);
}
