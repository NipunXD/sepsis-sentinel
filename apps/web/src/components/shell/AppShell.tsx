"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity, BellRing, Cpu, FlaskConical, Gauge, Hospital, Pause, Play, RotateCcw, ScrollText, SlidersHorizontal, X, type LucideIcon,
} from "lucide-react";

import { api } from "@/lib/api";
import { useWardStream } from "@/lib/live";
import { useSession } from "@/lib/session";
import type { Alert, SiteSummary } from "@/lib/types";
import { cn, initials } from "@/lib/utils";

interface Item { href: string; label: string; icon: LucideIcon; title: string; subtitle: string; badge?: "alerts" | "proposals" }

const NAV: { group: string; items: Item[] }[] = [
  {
    group: "Care",
    items: [
      { href: "/ward", label: "Ward", icon: Activity, title: "Ward", subtitle: "Every bed, scored hourly. Alerts fire within the unit's alarm budget." },
      { href: "/alerts", label: "Alerts", icon: BellRing, badge: "alerts", title: "Alerts", subtitle: "Respond to each alert: acknowledge, start the bundle, or dismiss with a reason." },
    ],
  },
  {
    group: "Governance",
    items: [
      { href: "/policy", label: "Alarm policy", icon: SlidersHorizontal, badge: "proposals", title: "Alarm policy", subtitle: "Budget, threshold and model for this unit. Changes need a second person." },
      { href: "/onboarding", label: "Site onboarding", icon: Hospital, title: "Site onboarding", subtitle: "Validate a model at a hospital it was not trained on, before staff see its alerts." },
      { href: "/evaluation", label: "Evaluation", icon: FlaskConical, title: "Evaluation", subtitle: "Every claim measured against a threshold it has to clear." },
      { href: "/models", label: "Models", icon: Cpu, title: "Models", subtitle: "What is trained, what is served, and where it is deployed." },
      { href: "/audit", label: "Audit log", icon: ScrollText, title: "Audit log", subtitle: "Hash-chained record of every alert response and policy change." },
    ],
  },
];
const ITEMS = NAV.flatMap((g) => g.items);

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { site, setSite, user, setUser, meta } = useSession();
  const [toasts, setToasts] = useState<Alert[]>([]);
  // a new live alert pages whoever is looking at the app, whatever page they are on
  useWardStream(site, (ids) => {
    void api<Alert[]>(`/alerts?site=${site}&status=all&limit=20`).then((rows) => {
      const fresh = rows.filter((a) => ids.includes(a.id));
      if (!fresh.length) return;
      setToasts((t) => [...fresh, ...t].slice(0, 3));
      setTimeout(() => setToasts((t) => t.filter((x) => !fresh.some((f) => f.id === x.id))), 9000);
    });
  });
  const sites = useQuery({ queryKey: ["sites"], queryFn: () => api<SiteSummary[]>("/sites") });
  const current = sites.data?.find((s) => s.site === site);
  const active = pathname.startsWith("/patients") ? { title: "Patient chart", subtitle: "Risk, vitals, labs and why the model scores this patient the way it does." }
    : ITEMS.find((i) => pathname.startsWith(i.href));

  return (
    <div className="flex h-full bg-bg">
      <aside className="flex w-sidebar shrink-0 flex-col border-r border-border bg-surface">
        <div className="flex h-header shrink-0 items-center gap-2.5 border-b border-border px-4">
          <div className="brand-mark flex h-8 w-8 items-center justify-center rounded-lg text-white" aria-hidden><Gauge size={16} strokeWidth={2.4} /></div>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold tracking-tight">Sepsis Sentinel</p>
            <p className="truncate text-2xs text-fg-subtle">{meta?.sites[site] ?? "ICU"} · 16 beds</p>
          </div>
        </div>
        <nav className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {NAV.map((g) => (
            <div key={g.group}>
              <p className="section-label mb-1.5 px-2.5">{g.group}</p>
              <ul className="space-y-0.5">
                {g.items.map(({ href, label, icon: Icon, badge }) => {
                  const on = pathname.startsWith(href) || (href === "/ward" && pathname.startsWith("/patients"));
                  const n = badge === "alerts" ? current?.policy.status === "live" ? current?.open_alerts : 0 : badge === "proposals" ? current?.pending_policies : 0;
                  return (
                    <li key={href}>
                      <Link href={href} className={cn("flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium transition-colors",
                        on ? "bg-accent-muted text-accent" : "text-fg-muted hover:bg-surface-raised hover:text-fg")}>
                        <Icon size={16} className="shrink-0" />
                        <span className="flex-1 truncate">{label}</span>
                        {n ? <span className={cn("tnum rounded-full px-1.5 text-2xs font-bold", badge === "alerts" ? "bg-danger text-white" : "bg-warn/15 text-warn")}>{n}</span> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="shrink-0 border-t border-border p-3">
          <div className="flex items-center gap-2.5 rounded-lg bg-surface-raised p-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/10 text-2xs font-bold text-accent">{user ? initials(user.name) : "··"}</span>
            <div className="min-w-0 flex-1 leading-tight">
              <label htmlFor="user" className="sr-only">Signed in as</label>
              <select id="user" value={user?.id ?? ""} onChange={(e) => setUser(e.target.value)}
                className="w-full truncate bg-transparent text-xs font-semibold outline-none">
                {meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <p className="truncate text-2xs text-fg-subtle">{user?.title}</p>
            </div>
          </div>
          <p className="mt-2 px-1 text-2xs leading-snug text-fg-subtle">Demo roles. Switch to see what each one is allowed to do.</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-header shrink-0 items-center gap-3 border-b border-border bg-surface px-5">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold tracking-tight">{active?.title ?? "Sepsis Sentinel"}</h1>
            <p className="truncate text-2xs text-fg-subtle">{active?.subtitle}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <div className="flex rounded-lg border border-border bg-surface-raised p-0.5" role="group" aria-label="Hospital">
              {(sites.data ?? []).map((s) => (
                <button key={s.site} type="button" onClick={() => setSite(s.site)}
                  className={cn("flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors",
                    s.site === site ? "bg-surface text-fg shadow-xs" : "text-fg-subtle hover:text-fg")}>
                  <span className={cn("h-1.5 w-1.5 rounded-full", s.policy.status === "live" ? "bg-ok" : "bg-info")} />
                  Hospital {s.site}
                  {s.policy.status === "shadow" ? <span className="text-2xs font-medium text-info">shadow</span> : null}
                </button>
              ))}
            </div>
            {current ? <WardClock s={current} /> : null}
            {current ? (
              <Link href="/policy" className="hidden h-7 items-center gap-1.5 rounded-full bg-surface-raised px-2.5 text-2xs font-semibold text-fg-muted ring-1 ring-inset ring-border hover:text-fg xl:flex">
                Policy v{current.policy.version} · budget {current.policy.budget} · {current.policy.model.replace("lgbm_", "LightGBM-")}
              </Link>
            ) : null}
            <LlmPill />
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
        <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-[340px] flex-col gap-2" aria-live="assertive">
          {toasts.map((a) => (
            <div key={a.id} className="pointer-events-auto flex animate-fade-in-up items-start gap-3 rounded-xl border border-danger/40 bg-surface p-3 shadow-popover">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-danger text-white"><BellRing size={14} /></span>
              <Link href={`/patients/${a.pid}`} className="min-w-0 flex-1" onClick={() => setToasts((t) => t.filter((x) => x.id !== a.id))}>
                <p className="text-sm font-semibold">Sepsis alert · Bed {String(a.bed).padStart(2, "0")}</p>
                <p className="text-2xs text-fg-subtle">{a.sex} {a.age} · risk {(100 * a.risk).toFixed(1)}%{a.drivers[0] ? ` · ${a.drivers[0].label}` : ""}</p>
              </Link>
              <button type="button" aria-label="Dismiss notification" className="text-fg-subtle hover:text-fg" onClick={() => setToasts((t) => t.filter((x) => x.id !== a.id))}><X size={14} /></button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function WardClock({ s }: { s: SiteSummary }) {
  const qc = useQueryClient();
  const { meta } = useSession();
  const set = useMutation({
    mutationFn: (body: object) => api(`/sites/${s.site}/clock`, { json: body }),
    onSuccess: () => qc.invalidateQueries(),
  });
  return (
    <div className="flex h-8 items-center gap-1 rounded-lg border border-border bg-surface pl-2.5 pr-1 shadow-xs">
      <span className="tnum mr-1 text-xs font-semibold">{s.clock}</span>
      <button type="button" className="btn btn-ghost h-6 w-6 px-0" title={s.playing ? "Pause the ward" : "Resume the ward"}
        onClick={() => set.mutate({ playing: !s.playing })}>{s.playing ? <Pause size={13} /> : <Play size={13} />}</button>
      <select aria-label="Ward speed" value={s.speed} onChange={(e) => set.mutate({ speed: Number(e.target.value) })}
        className="h-6 rounded-md bg-transparent text-2xs font-semibold text-fg-subtle outline-none">
        {meta?.speeds.map((v) => <option key={v} value={v}>{v} h/s</option>)}
      </select>
      <button type="button" className="btn btn-ghost h-6 w-6 px-0" title="Restart the replay from day 1 (clears this ward's alerts)"
        onClick={() => set.mutate({ reset: true })}><RotateCcw size={13} /></button>
    </div>
  );
}

function LlmPill() {
  const q = useQuery({ queryKey: ["llm"], queryFn: () => api<{ reachable: boolean; model: string; loaded: boolean }>("/llm"), refetchInterval: 30000 });
  const ok = q.data?.reachable && q.data.loaded;
  return (
    <span title={ok ? `${q.data?.model} on this machine via LM Studio` : "Local model not reachable: handoff notes use the template"}
      className={cn("hidden h-7 items-center gap-1.5 rounded-full px-2.5 text-2xs font-semibold ring-1 ring-inset lg:flex",
        ok ? "bg-ok/10 text-ok ring-ok/25" : "bg-surface-raised text-fg-subtle ring-border")}>
      <span className={cn("h-1.5 w-1.5 rounded-full", ok ? "bg-ok" : "bg-fg-subtle")} />
      {ok ? "Local LLM" : "LLM offline"}
    </span>
  );
}
