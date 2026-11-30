export type Site = "A" | "B";
export type BedState = "alarm" | "watch" | "stable";

export interface Projected {
  measured_on: string;
  alerts_per_100bd: number;
  sensitivity: number;
  median_lead_h: number | null;
  nna: number | null;
  utility: number;
  watch_per_100bd: number;
  watch_extra_sensitivity: number;
  auroc: number;
  auprc: number;
  ece: number;
  prevalence: number;
  fit_patients: number;
  calibration?: "isotonic" | "platt";
}

export interface Policy {
  site: Site;
  version: number;
  model: string;
  budget: number;
  watch_x: number;
  fit_site: Site;
  fit_n: number | null;
  threshold: number;
  watch_threshold: number;
  threshold_p?: number;
  watch_threshold_p?: number;
  status: "live" | "shadow" | "proposed" | "rejected" | "superseded";
  target_status: "live" | "shadow";
  created_by: string;
  approved_by: string | null;
  created_at: number;
  note: string;
  projected: Projected;
}

export interface WardStats {
  bed_days: number;
  alerts: { live: number; shadow: number };
  alerts_per_100bd: number;
  status: Record<string, number>;
  answered_share: number | null;
  caught: number;
  missed: number;
  median_lead_h: number | null;
}

export interface Bed {
  bed: number;
  empty: boolean;
  next_in_h?: number | null;
  pid?: number;
  age?: number;
  sex?: string;
  hour?: number;
  los?: number;
  state?: BedState;
  risk?: number;
  trend?: number[];
  vitals?: { hr: number | null; map: number | null; spo2: number | null; rr: number | null; temp: number | null };
  mews?: number;
  alert?: { id: number; status: string; ward_hour: number } | null;
  outcome?: { onset_hour: number; caught: boolean; lead_h: number | null; final: boolean } | null;
}

export interface Ward {
  site: Site;
  name: string;
  t: number;
  t0: number;
  end: number;
  clock: string;
  playing: boolean;
  speed: number;
  beds: Bed[];
  stats: WardStats;
  policy: Policy;
}

export interface SiteSummary {
  site: Site;
  name: string;
  t: number;
  clock: string;
  playing: boolean;
  speed: number;
  policy: Policy;
  stats: WardStats;
  open_alerts: number;
  pending_policies: number;
}

export interface Driver {
  feature: string;
  label: string;
  value: number | null;
  contribution: number;
}

export interface Alert {
  id: number;
  site: Site;
  pid: number;
  bed: number;
  ward_hour: number;
  stay_hour: number;
  risk: number;
  drivers: Driver[];
  shadow: number;
  policy_version: number;
  status: "open" | "acknowledged" | "escalated" | "dismissed" | "expired";
  reason: string | null;
  actor: string | null;
  acted_hour: number | null;
  age: number;
  sex: string;
  clock: string;
  age_h: number;
  septic: boolean;
}

export interface Lab {
  hour: number;
  name: string;
  label: string;
  value: number;
}

export interface Patient {
  pid: number;
  site: Site;
  age: number;
  sex: string;
  n: number;
  hosp_adm_h: number | null;
  bed: number;
  hour: number;
  admitted_clock: string;
  discharged: boolean;
  risk: number[];
  state: BedState;
  alarm_hours: number[];
  vitals: Record<"hr" | "map" | "sbp" | "spo2" | "rr" | "temp", (number | null)[]> & { mews: number[] };
  labs: Lab[];
  alerts: { id: number; stay_hour: number; risk: number; status: string; reason: string | null; actor: string | null; shadow: number }[];
  onset: number | null;
  policy: Policy;
}

export interface Explanation {
  hour: number;
  risk: number;
  model: string;
  base: number;
  logit: number;
  up: Driver[];
  down: Driver[];
}

export interface Metric {
  label: string;
  value: number;
  fmt: string;
  threshold: number | null;
  op: ">=" | "<=" | null;
  pass: boolean | null;
  note: string | null;
}

export interface Suite {
  name: string;
  about: string;
  status: "passing" | "failing" | "tracked";
  metrics: Metric[];
}

export interface User {
  id: string;
  name: string;
  role: "intensivist" | "nurse" | "informatics";
  title: string;
}

export interface Meta {
  users: User[];
  sites: Record<Site, string>;
  speeds: number[];
  models: Record<string, string>;
  dismiss_reasons: string[];
}
