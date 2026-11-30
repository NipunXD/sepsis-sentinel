import type { Driver } from "@/lib/types";

export function driverValue(d: Driver) {
  if (d.value == null) return "never measured";
  if (/measured this hour/.test(d.label)) return d.value ? "yes" : "no";
  if (d.label === "Sex") return d.value ? "male" : "female";
  return String(d.value);
}

export function DriverChip({ d }: { d: Driver }) {
  const v = driverValue(d);
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-1.5 py-0.5 text-2xs">
      <span className="text-fg-muted">{d.label}</span>
      <span className="font-semibold text-fg">{String(v)}</span>
      <span className="font-mono text-danger">+{d.contribution.toFixed(2)}</span>
    </span>
  );
}
