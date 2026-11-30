"use client";

import { useQuery } from "@tanstack/react-query";
import { ShieldAlert, ShieldCheck } from "lucide-react";

import { Empty, ErrorNote, Skeleton } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { ago, cn } from "@/lib/utils";

interface Entry { id: number; ts: number; actor: string; action: string; site: string | null; detail: Record<string, unknown>; hash: string }
interface Audit { verify: { ok: boolean; entries: number; head?: string; broken_at?: number }; entries: Entry[] }

const TONE: Record<string, string> = {
  "policy.approved": "text-ok", "policy.deployed": "text-ok", "policy.proposed": "text-warn", "policy.rejected": "text-danger",
  "alert.escalated": "text-ok", "alert.dismissed": "text-fg-muted", "alert.acknowledged": "text-accent", "ward.reset": "text-fg-subtle",
};

export default function AuditPage() {
  const q = useQuery({ queryKey: ["audit"], queryFn: () => api<Audit>("/audit"), refetchInterval: 5000 });
  if (q.error) return <div className="p-6"><ErrorNote error={q.error} /></div>;
  if (!q.data) return <div className="p-6"><Skeleton className="h-96" /></div>;
  const v = q.data.verify;
  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-6">
      <div className={cn("card flex items-center gap-3 px-5 py-4", !v.ok && "border-danger/40")}>
        {v.ok ? <ShieldCheck className="text-ok" /> : <ShieldAlert className="text-danger" />}
        <div className="min-w-0">
          <p className="text-sm font-semibold">{v.ok ? `Chain intact · ${v.entries} entries verified` : `Chain broken at entry ${v.broken_at}`}</p>
          <p className="truncate font-mono text-2xs text-fg-subtle">{v.ok ? `head ${v.head}` : "an entry was altered after it was written"}</p>
        </div>
        <p className="ml-auto max-w-md text-right text-2xs text-fg-subtle">Each entry hashes the one before it, so changing any past alert response or policy decision breaks every hash after it.</p>
      </div>
      <section className="card">
        {!q.data.entries.length ? <Empty title="Nothing recorded yet" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-border text-left text-2xs uppercase tracking-wider text-fg-subtle">
                {["#", "When", "Who", "Action", "Hospital", "Detail", "Hash"].map((h) => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-border">
                {q.data.entries.map((e) => (
                  <tr key={e.id}>
                    <td className="tnum px-4 py-2.5 text-fg-subtle">{e.id}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-fg-subtle">{ago(e.ts)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-medium">{e.actor}</td>
                    <td className={cn("whitespace-nowrap px-4 py-2.5 font-mono font-semibold", TONE[e.action] ?? "text-fg")}>{e.action}</td>
                    <td className="px-4 py-2.5">{e.site ?? "—"}</td>
                    <td className="px-4 py-2.5 text-fg-muted">{Object.entries(e.detail).map(([k, val]) => `${k}: ${val}`).join(" · ")}</td>
                    <td className="px-4 py-2.5 font-mono text-2xs text-fg-subtle">{e.hash.slice(0, 12)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
