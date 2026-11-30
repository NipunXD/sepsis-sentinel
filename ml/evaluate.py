"""All downstream analysis on out/scores.parquet: calibration, alarm budgets, cross-site, recalibration.

Writes out/table_*.md, out/results.json, figures/*.png and out/evidence.json (read by build_app.py).

Conventions
- Every operating point is a threshold on the model's raw score. A monotone calibrator doesn't
  change which hours alarm, so "pick the threshold that meets the budget" and "pick the probability
  cutoff that meets the budget" are the same rule; the calibrator decides what probability is shown.
- Thresholds come from the *calibration* split of whichever site supplies them; metrics are always
  on the *test* split of the site being deployed to.
"""
import json
from pathlib import Path
import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from sklearn.metrics import roc_auc_score, average_precision_score, brier_score_loss

import features as F
from metrics import Cohort, CALIBRATORS, ece

ROOT = Path(__file__).resolve().parents[1]
OUT, FIG = ROOT / "out", ROOT / "figures"
FIG.mkdir(exist_ok=True)
MODELS, SITES = ["lgbm", "gru"], "AB"
BUDGETS = [5, 10, 20, 40]                    # alerts per 100 bed-days (tables)
MONITOR_BUDGETS = [2, 3, 5, 7, 10, 15, 20, 30, 40, 60, 80]   # slider stops in the monitor
HEADLINE = 20
WATCH_X = 3                                   # watch band = what a 3x larger budget would flag
RECAL_N = [25, 50, 100, 250, 500, 1000, 2000, 4000]
REPS = 20
Q = 1 - np.logspace(-4.5, np.log10(0.6), 300)  # score-quantile grid, dense in the top tail
rng = np.random.default_rng(0)
COL = {"lgbm": "#2a78d6", "gru": "#eb6834", "mews": "#1baf7a", "grey": "#8a8984", "ink": "#52514e"}
plt.rcParams.update({"font.size": 9, "axes.spines.top": False, "axes.spines.right": False,
                     "axes.edgecolor": "#8a8984", "axes.grid": True, "grid.color": "#e4e3df",
                     "grid.linewidth": 0.6, "lines.linewidth": 2})

df = F.load()
S = pd.read_parquet(OUT / "scores.parquet")
S["mews"], S["qsofa"] = F.mews(df).values, F.qsofa(df).values
y = df["SepsisLabel"].values
pid = df["pid"].values
M = {(s, sp): ((df["site"] == s) & (df["split"] == sp)).values for s in SITES for sp in ["cal", "test"]}
C = {k: Cohort(pid[m], y[m]) for k, m in M.items()}


def sc(col, site, split):
    return S[col].values[M[site, split]]


def ys(site, split):
    return y[M[site, split]]


def curve(cohort, s, grid):
    return pd.DataFrame([cohort.at(s >= t) for t in grid])


def pick(rates, budget):
    """Index of the lowest grid threshold whose alert rate fits the budget (rates fall as index rises)."""
    ok = np.flatnonzero(np.asarray(rates) <= budget)
    return ok[0] if len(ok) else len(rates) - 1


# ---------------------------------------------------------------- 1. discrimination
def boot_ci(site, s, fn, reps=100):
    m = M[site, "test"]
    _, pidx = np.unique(pid[m], return_inverse=True)
    P = pidx.max() + 1
    vals = []
    for _ in range(reps):
        w = np.bincount(rng.integers(0, P, P), minlength=P)[pidx]
        vals.append(fn(y[m], s, sample_weight=w))
    return np.percentile(vals, [2.5, 97.5])


disc = []
for src in SITES:
    for tgt in SITES:
        for model in MODELS + ["mews", "qsofa"]:
            if model in ("mews", "qsofa") and src != tgt:
                continue
            col = model if model in ("mews", "qsofa") else f"{model}_{src}"
            s = sc(col, tgt, "test")
            yt = ys(tgt, "test")
            r = dict(model=model, train=src if col != model else "-", test=tgt,
                     auroc=roc_auc_score(yt, s), auprc=average_precision_score(yt, s))
            r["auroc_lo"], r["auroc_hi"] = boot_ci(tgt, s, roc_auc_score)
            r["auprc_lo"], r["auprc_hi"] = boot_ci(tgt, s, average_precision_score)
            disc.append(r)
disc = pd.DataFrame(disc)
print(disc.round(3))

# ---------------------------------------------------------------- 2. calibration
cal = {(m, s, k): fn(sc(f"{m}_{s}", s, "cal"), ys(s, "cal")) for m in MODELS for s in SITES for k, fn in CALIBRATORS.items()}
calrows = []
for model in MODELS:
    for src in SITES:
        for tgt in SITES:
            raw, yt = sc(f"{model}_{src}", tgt, "test"), ys(tgt, "test")
            opts = {"raw": raw}
            opts.update({f"{k} ({src})": cal[model, src, k](raw) for k in CALIBRATORS})
            if src != tgt:   # full recalibration on the target site's calibration split
                opts[f"isotonic ({tgt}, full recal)"] = CALIBRATORS["isotonic"](sc(f"{model}_{src}", tgt, "cal"), ys(tgt, "cal"))(raw)
            for k, p in opts.items():
                calrows.append(dict(model=model, train=src, test=tgt, calibration=k,
                                    brier=brier_score_loss(yt, p), ece=ece(p, yt), mean_p=p.mean(), prevalence=yt.mean()))
calt = pd.DataFrame(calrows)
print(calt.round(4))

# ---------------------------------------------------------------- 3. operating points
grids, test_curves, cal_rates = {}, {}, {}
for model in MODELS:
    for src in SITES:
        col = f"{model}_{src}"
        grids[model, src] = g = np.unique(np.quantile(sc(col, src, "cal"), Q))
        for site in SITES:
            cal_rates[model, src, site] = np.array([C[site, "cal"].alert_rate(sc(col, site, "cal") >= t) for t in g])
            test_curves[model, src, site] = curve(C[site, "test"], sc(col, site, "test"), g)
mews_grid = np.arange(0, 12)
for site in SITES:
    cal_rates["mews", site] = np.array([C[site, "cal"].alert_rate(sc("mews", site, "cal") >= t) for t in mews_grid])
    test_curves["mews", site] = curve(C[site, "test"], sc("mews", site, "test"), mews_grid)


def row(name, model, src, tgt, budget, met, thr=None, extra=None):
    r = dict(method=name, model=model, train=src, test=tgt, budget=budget, threshold_p=thr, **met)
    r.update(extra or {})
    return r


ops = []
for tgt in SITES:
    ct = C[tgt, "test"]
    ops.append(row("qSOFA>=2 (no GCS)", "qsofa", "-", tgt, None, ct.at(sc("qsofa", tgt, "test") >= 2)))
    ops.append(row("MEWS>=5 (no AVPU)", "mews", "-", tgt, None, ct.at(sc("mews", tgt, "test") >= 5)))
    for b in BUDGETS:
        k = pick(cal_rates["mews", tgt], b)
        ops.append(row("MEWS at budget", "mews", "-", tgt, b, test_curves["mews", tgt].iloc[k].to_dict(), extra={"mews_cut": int(mews_grid[k])}))
    for model in MODELS:
        for src in SITES:
            col, g, iso = f"{model}_{src}", grids[model, src], cal[model, src, "isotonic"]
            tc = test_curves[model, src, tgt]
            ops.append(row("uncalibrated @0.5", model, src, tgt, None, ct.at(sc(col, tgt, "test") >= 0.5)))
            k_u = np.argmax(curve(C[src, "cal"], sc(col, src, "cal"), g)["utility"].values)
            ops.append(row("utility-optimal (no budget)", model, src, tgt, None, tc.iloc[k_u].to_dict(), float(iso([g[k_u]])[0])))
            for b in BUDGETS:
                k = pick(cal_rates[model, src, src], b)
                kw = pick(cal_rates[model, src, src], WATCH_X * b)
                met = tc.iloc[k].to_dict()
                watch = {"watch_per_100bd": tc.iloc[kw]["alerts_per_100bd"],
                         "watch_only_catch": tc.iloc[kw]["sensitivity"] - met["sensitivity"]}
                ops.append(row("calibrated + budget", model, src, tgt, b, met, float(iso([g[k]])[0]), watch))
                if src != tgt:
                    kf = pick(cal_rates[model, src, tgt], b)
                    ops.append(row("budget re-fit on target (full)", model, src, tgt, b, tc.iloc[kf].to_dict()))
ops = pd.DataFrame(ops)

# ---------------------------------------------------------------- 4. cross-site decomposition + recalibration curve
recal, decomp = [], []
for model in MODELS:
    for src in SITES:
        tgt = "B" if src == "A" else "A"
        g, tc = grids[model, src], test_curves[model, src, tgt]
        col = f"{model}_{src}"
        s_cal, s_test, y_test = sc(col, tgt, "cal"), sc(col, tgt, "test"), ys(tgt, "test")
        cal_pids = np.unique(pid[M[tgt, "cal"]])
        cal_pid_arr = pid[M[tgt, "cal"]]
        for b in BUDGETS:
            native = test_curves[model, tgt, tgt].iloc[pick(cal_rates[model, tgt, tgt], b)]
            full = tc.iloc[pick(cal_rates[model, src, tgt], b)]
            none = tc.iloc[pick(cal_rates[model, src, src], b)]
            decomp.append(dict(model=model, train=src, test=tgt, budget=b,
                               u_native=native.utility, u_full_refit=full.utility, u_no_adapt=none.utility,
                               alerts_native=native.alerts_per_100bd, alerts_full=full.alerts_per_100bd,
                               alerts_no_adapt=none.alerts_per_100bd,
                               sens_native=native.sensitivity, sens_full=full.sensitivity, sens_no_adapt=none.sensitivity))
        for n in RECAL_N:
            for rep in range(REPS if n < len(cal_pids) else 1):
                take = np.isin(cal_pid_arr, rng.choice(cal_pids, min(n, len(cal_pids)), replace=False))
                cs = Cohort(cal_pid_arr[take], ys(tgt, "cal")[take])
                rates = np.array([cs.alert_rate(s_cal[take] >= t) for t in g])
                r = dict(model=model, train=src, test=tgt, n=n, rep=rep)
                for k_name, fn in [("platt", CALIBRATORS["platt"]), ("isotonic", CALIBRATORS["isotonic"])]:
                    if ys(tgt, "cal")[take].any():
                        p = fn(s_cal[take], ys(tgt, "cal")[take])(s_test)
                        r[f"brier_{k_name}"], r[f"ece_{k_name}"] = brier_score_loss(y_test, p), ece(p, y_test)
                for b in MONITOR_BUDGETS:
                    r[f"k_{b}"], r[f"kw_{b}"] = pick(rates, b), pick(rates, WATCH_X * b)
                    m = tc.iloc[r[f"k_{b}"]]
                    r[f"util_{b}"], r[f"alerts_{b}"], r[f"sens_{b}"] = m.utility, m.alerts_per_100bd, m.sensitivity
                recal.append(r)
decomp = pd.DataFrame(decomp)
recal = pd.DataFrame(recal)
decomp["rank_loss"] = decomp.u_native - decomp.u_full_refit
decomp["threshold_loss"] = decomp.u_full_refit - decomp.u_no_adapt
decomp["alert_ratio_no_adapt"] = decomp.alerts_no_adapt / decomp.budget


def boot_decomp(model, src, tgt, b, reps=200):
    """Patient-bootstrap 95% CIs for the two loss terms; thresholds stay fixed, only test patients resample."""
    m = M[tgt, "test"]
    p_, y_ = pid[m], y[m]
    starts = np.flatnonzero(np.r_[True, p_[1:] != p_[:-1]])
    L = np.diff(np.r_[starts, len(p_)])
    g_src, g_tgt = grids[model, src], grids[model, tgt]
    alarms = {"native": sc(f"{model}_{tgt}", tgt, "test") >= g_tgt[pick(cal_rates[model, tgt, tgt], b)],
              "full": sc(f"{model}_{src}", tgt, "test") >= g_src[pick(cal_rates[model, src, tgt], b)],
              "none": sc(f"{model}_{src}", tgt, "test") >= g_src[pick(cal_rates[model, src, src], b)]}
    out = []
    for _ in range(reps):
        idx = rng.integers(0, len(starts), len(starts))
        Li = L[idx]
        rows = np.repeat(starts[idx] - np.r_[0, np.cumsum(Li)[:-1]], Li) + np.arange(Li.sum())
        c = Cohort(np.repeat(np.arange(len(idx)), Li), y_[rows])
        u = {k: c.at(a[rows])["utility"] for k, a in alarms.items()}
        out.append((u["native"] - u["full"], u["full"] - u["none"]))
    return np.percentile(out, [2.5, 97.5], axis=0)


ci = [boot_decomp(r.model, r.train, r.test, r.budget) for r in decomp.itertuples()]
decomp["rank_loss_lo"], decomp["rank_loss_hi"] = [c[0, 0] for c in ci], [c[1, 0] for c in ci]
decomp["threshold_loss_lo"], decomp["threshold_loss_hi"] = [c[0, 1] for c in ci], [c[1, 1] for c in ci]
print(decomp.round(3))


# ---------------------------------------------------------------- 5. figures
def reliability(ax, p, yt, label, color, bins=12):
    edges = np.unique(np.quantile(p, np.linspace(0, 1, bins + 1)))
    idx = np.clip(np.searchsorted(edges, p, side="right") - 1, 0, len(edges) - 2)
    cnt = np.bincount(idx)
    ok = cnt > 0
    xp, yo = np.bincount(idx, p)[ok] / cnt[ok], np.bincount(idx, yt)[ok] / cnt[ok]
    ax.plot(xp, yo, "-o", color=color, ms=4, label=label)
    return max(xp.max(), yo.max())


def rel_axes(ax, title, lim=0.3):
    ax.plot([0, lim], [0, lim], color=COL["grey"], lw=1, ls="--")
    ax.set(xlim=(0, lim), ylim=(0, lim), xlabel="predicted probability", ylabel="observed rate", title=title)
    ax.legend(frameon=False, fontsize=8)


# fig 1: in-site calibration
fig, axes = plt.subplots(1, 2, figsize=(9, 4))
for ax, model in zip(axes, MODELS):
    raw, yt = sc(f"{model}_A", "A", "test"), ys("A", "test")
    reliability(ax, raw, yt, "raw (class-weighted)", COL["grey"])
    reliability(ax, cal[model, "A", "temperature"](raw), yt, "temperature", COL["gru"])
    reliability(ax, cal[model, "A", "isotonic"](raw), yt, "isotonic", COL["lgbm"])
    ax.set_xlim(0, 1); ax.set_ylim(0, 0.35)
    ax.plot([0, 1], [0, 1], color=COL["grey"], lw=1, ls="--")
    ax.set(xlabel="predicted probability", ylabel="observed rate", title=f"{model.upper()}, train A, test A")
    ax.legend(frameon=False, fontsize=8)
fig.tight_layout(); fig.savefig(FIG / "reliability_insite.png", dpi=160); plt.close(fig)

# fig 2: cross-site calibration drift
fig, axes = plt.subplots(2, 2, figsize=(9, 8))
for row, model in zip(axes, MODELS):
    for ax, src in zip(row, SITES):
        tgt = "B" if src == "A" else "A"
        raw, yt = sc(f"{model}_{src}", tgt, "test"), ys(tgt, "test")
        hi = reliability(ax, cal[model, src, "isotonic"](raw), yt, f"calibrated on {src} (no adaptation)", COL["gru"], 20)
        p_full = CALIBRATORS["isotonic"](sc(f"{model}_{src}", tgt, "cal"), ys(tgt, "cal"))(raw)
        hi = max(hi, reliability(ax, p_full, yt, f"recalibrated on {tgt} (full cal split)", COL["lgbm"], 20))
        rel_axes(ax, f"{model.upper()} trained {src}, tested {tgt}", 1.1 * hi)
fig.tight_layout(); fig.savefig(FIG / "reliability_crosssite.png", dpi=160); plt.close(fig)

# fig 3: sensitivity vs alert burden (test split), in-site and cross-site
fig, axes = plt.subplots(1, 2, figsize=(9, 4), sharey=True)
for ax, tgt in zip(axes, SITES):
    other = "B" if tgt == "A" else "A"
    for model in MODELS:
        t = test_curves[model, tgt, tgt]
        ax.plot(t.alerts_per_100bd, t.sensitivity, color=COL[model], label=f"{model.upper()} trained {tgt}")
        t = test_curves[model, other, tgt]
        ax.plot(t.alerts_per_100bd, t.sensitivity, color=COL[model], ls=":", label=f"{model.upper()} trained {other}")
    t = test_curves["mews", tgt].iloc[1:]
    ax.plot(t.alerts_per_100bd, t.sensitivity, "-o", ms=4, color=COL["mews"], label="MEWS (cuts 1-11)")
    ax.axvline(HEADLINE, color=COL["grey"], lw=1)
    ax.set(xscale="log", xlim=(1, 300), xlabel="alerts per 100 bed-days (log)", title=f"Tested on hospital {tgt}")
    ax.legend(frameon=False, fontsize=8)
axes[0].set_ylabel("septic patients caught in [-12h, +3h]")
fig.tight_layout(); fig.savefig(FIG / "budget_curves.png", dpi=160); plt.close(fig)

# fig 4: recalibration sample size
fig, axes = plt.subplots(1, 2, figsize=(9, 4))
for model in MODELS:
    for src, ls in zip(SITES, ["-", ":"]):
        r = recal[(recal.model == model) & (recal.train == src)].groupby("n")
        lab = f"{model.upper()} {src}->{'B' if src == 'A' else 'A'}"
        med = r[f"alerts_{HEADLINE}"].median()
        axes[0].plot(med.index, med.values, ls, color=COL[model], marker="o", ms=4, label=lab)
        na = decomp.query("model==@model and train==@src and budget==@HEADLINE").alerts_no_adapt.iloc[0]
        axes[0].axhline(na, color=COL[model], ls=ls, lw=1, alpha=.6)
        axes[0].fill_between(med.index, r[f"alerts_{HEADLINE}"].quantile(.1), r[f"alerts_{HEADLINE}"].quantile(.9), color=COL[model], alpha=.12, lw=0)
        e = r["ece_platt"].median()
        axes[1].plot(e.index, e.values, ls, color=COL[model], marker="o", ms=4, label=lab + " (Platt)")
        e = r["ece_isotonic"].median()
        axes[1].plot(e.index, e.values, ls, color=COL[model], alpha=.45, label=lab + " (isotonic)")
axes[0].axhline(HEADLINE, color=COL["grey"], lw=1, ls="--")
axes[0].set(xscale="log", xlabel="labelled target-site patients used", ylabel=f"realised alerts / 100 bed-days\n(budget {HEADLINE}; band 10-90%; thin line = no adaptation)",
            title="Budget compliance after re-fitting")
axes[1].set(xscale="log", xlabel="labelled target-site patients used", ylabel="ECE on target test", title="Probability calibration")
for ax in axes:
    ax.legend(frameon=False, fontsize=7)
fig.tight_layout(); fig.savefig(FIG / "recalibration_n.png", dpi=160); plt.close(fig)


# ---------------------------------------------------------------- 6. tables + monitor data
def md(d, cols, fmt=3):
    d = d[cols].copy()
    for c in d.columns:
        if d[c].dtype.kind == "f":
            d[c] = d[c].map(lambda v: "" if pd.isna(v) else f"{v:.{fmt}f}")
    return d.to_markdown(index=False)


def rel_points(p, yt, bins=10):
    edges = np.unique(np.quantile(p, np.linspace(0, 1, bins + 1)))
    idx = np.clip(np.searchsorted(edges, p, side="right") - 1, 0, len(edges) - 2)
    cnt = np.bincount(idx)
    return [[float(a), float(b)] for a, b in zip(np.bincount(idx, p) / cnt, np.bincount(idx, yt) / cnt) if np.isfinite(a)]


monitor = {"budgets": MONITOR_BUDGETS, "watch_x": WATCH_X, "configs": {}}
for model in MODELS:
    for src in SITES:
        for tgt in SITES:
            g = grids[model, src]
            raw = sc(f"{model}_{src}", tgt, "test")
            tc = test_curves[model, src, tgt]
            entry = {
                "grid": [float(f"{v:.6g}") for v in g],      # raw-score thresholds, so the app can alarm on raw scores
                "p_src": [round(float(v), 4) for v in cal[model, src, "isotonic"](g)],
                "rate_src_cal": np.round(cal_rates[model, src, src], 2).tolist(),
                "rate_tgt_cal": np.round(cal_rates[model, src, tgt], 2).tolist(),
                "test": {c: np.round(tc[c].replace(np.inf, np.nan).values, 4).tolist() for c in tc.columns},
                "rel_src": rel_points(cal[model, src, "isotonic"](raw), ys(tgt, "test")),
                "auroc": float(disc.query("model==@model and train==@src and test==@tgt").auroc.iloc[0]),
                "auprc": float(disc.query("model==@model and train==@src and test==@tgt").auprc.iloc[0]),
            }
            if src != tgt:
                entry["p_tgt"] = [round(float(v), 4) for v in CALIBRATORS["isotonic"](sc(f"{model}_{src}", tgt, "cal"), ys(tgt, "cal"))(g)]
                entry["rel_tgt"] = rel_points(CALIBRATORS["isotonic"](sc(f"{model}_{src}", tgt, "cal"), ys(tgt, "cal"))(raw), ys(tgt, "test"))
                # median realised outcome when the budget threshold is re-fit on n target patients
                rr = recal[(recal.model == model) & (recal.train == src)]
                entry["recal"] = {int(n): {"k": [int(v[f"k_{b}"].median()) for b in MONITOR_BUDGETS],
                                           "kw": [int(v[f"kw_{b}"].median()) for b in MONITOR_BUDGETS],
                                           "alerts_p10": [round(float(v[f"alerts_{b}"].quantile(.1)), 2) for b in MONITOR_BUDGETS],
                                           "alerts_p90": [round(float(v[f"alerts_{b}"].quantile(.9)), 2) for b in MONITOR_BUDGETS]}
                                  for n, v in rr.groupby("n")}
            monitor["configs"][f"{model}|{src}|{tgt}"] = entry
monitor["mews"] = {s: {"rate_cal": cal_rates["mews", s].round(2).tolist(),
                       "test": {c: np.round(test_curves["mews", s][c].replace(np.inf, np.nan).values, 4).tolist() for c in test_curves["mews", s].columns}}
                   for s in SITES}
blob = json.dumps(monitor).replace("-Infinity", "null").replace("Infinity", "null").replace("NaN", "null")
(OUT / "evidence.json").write_text(blob)

recal_summary = recal.groupby(["model", "train", "test", "n"]).agg(
    **{f"alerts@{HEADLINE} median": (f"alerts_{HEADLINE}", "median"),
       f"alerts@{HEADLINE} p10": (f"alerts_{HEADLINE}", lambda v: v.quantile(.1)),
       f"alerts@{HEADLINE} p90": (f"alerts_{HEADLINE}", lambda v: v.quantile(.9)),
       f"utility@{HEADLINE}": (f"util_{HEADLINE}", "median"),
       f"sens@{HEADLINE}": (f"sens_{HEADLINE}", "median"),
       "ECE platt": ("ece_platt", "median"), "ECE isotonic": ("ece_isotonic", "median")}).reset_index()

pat = df.groupby(["site", "pid"]).agg(septic=("SepsisLabel", "max"), hours=("hour", "size")).groupby("site").agg(
    patients=("septic", "size"), septic_pct=("septic", "mean"), median_hours=("hours", "median"))
cohort = pd.DataFrame({s: dict(patients=int(pat.loc[s, "patients"]), septic_pct=100 * pat.loc[s, "septic_pct"],
                               median_stay_h=pat.loc[s, "median_hours"],
                               test_bed_days=C[s, "test"].bed_days, test_septic=int(C[s, "test"].n_septic)) for s in SITES}).T

sections = {
    "cohort": cohort.round(2).to_markdown(),
    "discrimination": md(disc, ["model", "train", "test", "auroc", "auroc_lo", "auroc_hi", "auprc", "auprc_lo", "auprc_hi"]),
    "calibration": md(calt, ["model", "train", "test", "calibration", "brier", "ece", "mean_p", "prevalence"], 4),
    "ops_insite": md(ops[(ops.train.isin(["-"]) | (ops.train == ops.test)) & (ops.budget.isna() | (ops.budget == HEADLINE))],
                     ["method", "model", "train", "test", "budget", "threshold_p", "alerts_per_100bd", "sensitivity", "median_lead_h", "nna", "utility", "watch_per_100bd", "watch_only_catch"]),
    "ops_budgets": md(ops[(ops.method == "calibrated + budget") & (ops.train == ops.test)],
                      ["model", "train", "test", "budget", "threshold_p", "alerts_per_100bd", "sensitivity", "median_lead_h", "nna", "utility", "watch_per_100bd", "watch_only_catch"]),
    "mews_budgets": md(ops[ops.method == "MEWS at budget"], ["test", "budget", "mews_cut", "alerts_per_100bd", "sensitivity", "median_lead_h", "nna", "utility"]),
    "ops_cross": md(ops[(ops.train != ops.test) & (ops.train != "-") & (ops.budget.isna() | (ops.budget == HEADLINE))],
                    ["method", "model", "train", "test", "budget", "alerts_per_100bd", "sensitivity", "median_lead_h", "nna", "utility"]),
    "decomp": md(decomp, ["model", "train", "test", "budget", "u_native", "u_full_refit", "u_no_adapt", "rank_loss", "rank_loss_lo", "rank_loss_hi",
                          "threshold_loss", "threshold_loss_lo", "threshold_loss_hi"]),
    "decomp_alerts": md(decomp, ["model", "train", "test", "budget", "alerts_native", "alerts_full", "alerts_no_adapt", "alert_ratio_no_adapt",
                                 "sens_native", "sens_full", "sens_no_adapt"]),
    "recal": md(recal_summary, list(recal_summary.columns)),
}
(OUT / "results.json").write_text(json.dumps({k: v for k, v in sections.items()}, indent=1))
for k, v in sections.items():
    (OUT / f"table_{k}.md").write_text(v + "\n")
# structured tables for the API's evaluation and model pages
tables = {"discrimination": disc, "calibration": calt, "operating_points": ops, "decomposition": decomp, "recalibration": recal_summary}
(OUT / "results_data.json").write_text(json.dumps({k: json.loads(v.to_json(orient="records")) for k, v in tables.items()}))
print("done")
