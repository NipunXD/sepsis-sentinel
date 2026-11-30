"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellOff, CheckCheck, Siren, X } from "lucide-react";

import { DriverChip } from "@/components/ui/DriverChip";
import { BudgetMeter, Empty, ErrorNote, Pill, Segmented, Skeleton } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Alert, Ward } from "@/lib/types";
import { cn, pct } from "@/lib/utils";

type Tab = "open" | "closed" | "shadow";

export default function AlertsPage() {
  const { site, can, user } = useSession();
  const ward = useQuery({ queryKey: ["ward", site], queryFn: () => api<Ward>(`/sites/${site}/ward`) });
  const shadowMode = ward.data?.policy.status === "shadow";
  const [tab, setTab] = useState<Tab>("open");
  const effective: Tab = shadowMode ? "shadow" : tab;
  const q = useQuery({
    queryKey: ["alerts", site, effective],
    queryFn: () => api<Alert[]>(`/alerts?site=${site}&status=${effective === "shadow" ? "all" : effective}&shadow=${effective === "shadow"}`),
  });
  const all = useQuery({ queryKey: ["alerts", site, "all"], queryFn: () => api<Alert[]>(`/alerts?site=${site}&status=all`) });
  const st = ward.data?.stats;
  const closed = (all.data ?? []).filter((a) => a.status !== "open");
  const reasons = closed.filter((a) => a.status === "dismissed").reduce<Record<string, number>>((m, a) => ({ ...m, [a.reason ?? "Other"]: (m[a.reason ?? "Other"] ?? 0) + 1 }), {});

  return (
    <div className="mx-auto grid max-w-[1500px] grid-cols-1 gap-5 p-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <section className="card min-w-0">
        <div className="card-header">
          <div className="flex items-center gap-2">
            <h2 className="card-title">{shadowMode ? "Shadow alerts" : "Alert inbox"}</h2>
            {!can("alert") && !shadowMode ? <span className="text-2xs text-fg-subtle">· read only for {user?.title}</span> : null}
          </div>
          {shadowMode ? <Pill status="shadow">Not shown to staff</Pill> : (
            <Segmented value={tab} onChange={setTab} size="xs"
              options={[{ value: "open", label: `Open${st ? ` (${st.status.open ?? 0})` : ""}` }, { value: "closed", label: "Answered & expired" }]} />
          )}
        </div>
        {q.error ? <div className="p-4"><ErrorNote error={q.error} /></div> : null}
        {!q.data ? <div className="space-y-3 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
          : !q.data.length ? (
            <Empty title={effective === "open" ? "No open alerts" : "Nothing here yet"} icon={<BellOff className="text-fg-subtle" />}>
              {effective === "open" ? "Alerts appear here when a bed's risk crosses the alarm threshold. Unanswered alerts expire after 6 hours." : "Answered, dismissed and expired alerts collect here."}
            </Empty>
          ) : (
            <ul className="divide-y divide-border">
              {q.data.map((a) => <AlertRow key={a.id} a={a} readOnly={effective === "shadow"} />)}
            </ul>
          )}
      </section>

      <aside className="space-y-5">
        {st && ward.data ? (
          <div className="card space-y-3 p-4">
            <p className="section-label">Alert burden this run</p>
            <BudgetMeter value={st.alerts_per_100bd} budget={ward.data.policy.budget} />
            <p className="text-2xs text-fg-subtle">{st.bed_days.toFixed(0)} bed-days. A ward can only act on so many alerts before people stop reading them; the budget is that limit.</p>
          </div>
        ) : null}
        {!shadowMode && st ? (
          <div className="card p-4">
            <p className="section-label mb-2">How alerts were answered</p>
            {(["escalated", "acknowledged", "dismissed", "expired", "open"] as const).map((s) => (
              <div key={s} className="flex items-center justify-between py-1.5 text-xs">
                <Pill status={s} />
                <span className="tnum font-semibold">{st.status[s] ?? 0}</span>
              </div>
            ))}
            {Object.keys(reasons).length ? (
              <div className="mt-3 border-t border-border pt-3">
                <p className="section-label mb-1.5">Dismissal reasons</p>
                {Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => (
                  <div key={r} className="flex justify-between py-1 text-xs"><span className="text-fg-muted">{r}</span><span className="tnum font-semibold">{n}</span></div>
                ))}
              </div>
            ) : null}
            <p className="mt-3 text-2xs text-fg-subtle">Expired alerts are the early sign of alert fatigue: nobody looked within 6 hours.</p>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function AlertRow({ a, readOnly }: { a: Alert; readOnly: boolean }) {
  const qc = useQueryClient();
  const { can, meta, site } = useSession();
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const act = useMutation({
    mutationFn: (body: { action: string; reason?: string }) => api(`/alerts/${a.id}`, { json: body }),
    onSuccess: () => {
      setDismissing(false);
      void qc.invalidateQueries({ queryKey: ["alerts", site] });
      void qc.invalidateQueries({ queryKey: ["ward", site] });
      void qc.invalidateQueries({ queryKey: ["sites"] });
    },
  });
  const allowed = can("alert") && a.status === "open" && !readOnly;
  return (
    <li className={cn("px-4 py-3.5", a.status === "open" && !readOnly && "bg-danger/[0.025]")}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="w-24 shrink-0">
          <p className="tnum text-xs font-semibold">{a.clock}</p>
          <p className="text-2xs text-fg-subtle">{a.status === "open" ? `open ${a.age_h} h` : `${a.age_h} h ago`}</p>
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/patients/${a.pid}`} className="text-sm font-semibold hover:text-accent">Bed {String(a.bed).padStart(2, "0")} · {a.sex} {a.age}</Link>
            <span className="tnum rounded-md bg-danger/10 px-1.5 py-0.5 text-2xs font-bold text-danger">risk {pct(a.risk, 1)}</span>
            <span className="text-2xs text-fg-subtle">ICU hour {a.stay_hour + 1} · policy v{a.policy_version}</span>
            {a.septic ? <span className="rounded-md bg-ok/10 px-1.5 py-0.5 text-2xs font-semibold text-ok">met Sepsis-3 since</span> : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {a.drivers.map((d) => <DriverChip key={d.feature} d={d} />)}
          </div>
          {a.status !== "open" ? (
            <p className="text-2xs text-fg-subtle"><Pill status={a.status} className="mr-1.5 h-5" />{a.reason}{a.actor ? ` · ${a.actor}` : ""}</p>
          ) : null}
        </div>
        {allowed ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button className="btn btn-primary" disabled={act.isPending} onClick={() => act.mutate({ action: "escalate" })}><Siren size={13} /> Start sepsis bundle</button>
            <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ action: "acknowledge" })}><CheckCheck size={13} /> Reviewed</button>
            <button className="btn btn-ghost" disabled={act.isPending} onClick={() => setDismissing((v) => !v)}><X size={13} /> Dismiss</button>
          </div>
        ) : a.status === "open" && !readOnly ? <span className="text-2xs text-fg-subtle">Only clinical staff can respond</span> : null}
      </div>
      {dismissing ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-surface-raised p-2.5 sm:ml-28">
          <label htmlFor={`r-${a.id}`} className="text-xs font-medium">Why is this not sepsis?</label>
          <select id={`r-${a.id}`} className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose a reason</option>
            {meta?.dismiss_reasons.map((r) => <option key={r}>{r}</option>)}
          </select>
          <button className="btn btn-danger" disabled={!reason || act.isPending} onClick={() => act.mutate({ action: "dismiss", reason })}>Dismiss alert</button>
        </div>
      ) : null}
      {act.error ? <div className="mt-2 sm:ml-28"><ErrorNote error={act.error} /></div> : null}
    </li>
  );
}
