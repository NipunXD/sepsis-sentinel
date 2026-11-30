"""Alarm policies: which model, which budget, which patients the threshold and calibration were fitted on.

A threshold is the lowest raw score whose alert rate on the fitting patients stays within the budget.
Projections are measured on patients the threshold was *not* fitted on whenever such patients exist.
"""
import time
from dataclasses import dataclass, field, asdict

import numpy as np

from metrics import Cohort, fit_isotonic, fit_platt, ece  # from ml/, on sys.path via the package init
from sklearn.metrics import roc_auc_score, average_precision_score

Q = 1 - np.logspace(-4.5, np.log10(0.6), 300)


def pick(rates, budget):
    ok = np.flatnonzero(np.asarray(rates) <= budget)
    return int(ok[0]) if len(ok) else len(rates) - 1


@dataclass
class Policy:
    site: str
    version: int
    model: str
    budget: float
    watch_x: float
    fit_site: str
    fit_n: int | None              # None = every calibration patient at fit_site
    threshold: float
    watch_threshold: float
    status: str                    # live | shadow | proposed | rejected | superseded
    created_by: str
    target_status: str = "live"    # what a proposal becomes once approved
    note: str = ""
    approved_by: str | None = None
    created_at: float = field(default_factory=time.time)
    projected: dict = field(default_factory=dict)

    def public(self, calibrator=None):
        d = asdict(self)
        if calibrator is not None:
            d["threshold_p"] = float(calibrator([self.threshold])[0])
            d["watch_threshold_p"] = float(calibrator([self.watch_threshold])[0])
        return d


def fit(store, *, site, model, budget, watch_x, fit_site, fit_n=None, seed=0):
    """Fit threshold + isotonic calibrator; return (thresholds, calibrator, projection)."""
    pool = store.pids(fit_site, "cal")
    rng = np.random.default_rng(seed)
    fit_pids = pool if fit_n is None or fit_n >= len(pool) else rng.choice(pool, fit_n, replace=False)
    s, y, p = store.cohort_arrays(model, fit_pids)
    c = Cohort(p, y)
    grid = np.unique(np.quantile(s, Q))
    rates = [c.alert_rate(s >= t) for t in grid]
    thr, thr_w = grid[pick(rates, budget)], grid[pick(rates, watch_x * budget)]
    # isotonic is a step function: on a few hundred patients its steps are coarse enough to print the same
    # risk for most of a ward. Below 1,000 patients use Platt scaling, which the re-fit study showed is as
    # accurate there and stays smooth.
    method = "isotonic" if fit_n is None or fit_n >= 1000 else "platt"
    calibrator = (fit_isotonic if method == "isotonic" else fit_platt)(s, y) if y.any() else (lambda v: np.zeros(len(v)))

    # measure on the deployment site's calibration patients that were not used for fitting
    held, held_name = np.setdiff1d(store.pids(site, "cal"), fit_pids), "held-out calibration patients"
    if not len(held):                       # fitted on every calibration patient: fall back to the test split
        held, held_name = store.pids(site, "test"), "test patients"
    hs, hy, hp = store.cohort_arrays(model, held)
    hc = Cohort(hp, hy)
    alarm = hc.at(hs >= thr)
    watch = hc.at(hs >= thr_w)
    proj = {
        "measured_on": f"{len(held):,} {held_name} at hospital {site}",
        "alerts_per_100bd": alarm["alerts_per_100bd"], "sensitivity": alarm["sensitivity"],
        "median_lead_h": alarm["median_lead_h"], "nna": alarm["nna"], "utility": alarm["utility"],
        "watch_per_100bd": watch["alerts_per_100bd"], "watch_extra_sensitivity": watch["sensitivity"] - alarm["sensitivity"],
        "auroc": float(roc_auc_score(hy, hs)), "auprc": float(average_precision_score(hy, hs)),
        "ece": ece(calibrator(hs), hy), "prevalence": float(hy.mean()),
        "fit_patients": int(len(fit_pids)), "calibration": method,
    }
    return float(thr), float(thr_w), calibrator, _clean(proj)


def tradeoff_curve(store, *, site, model, points=60):
    """Alerts vs sensitivity over thresholds on the site's calibration patients (for the what-if chart)."""
    s, y, p = store.cohort_arrays(model, store.pids(site, "cal"))
    c = Cohort(p, y)
    grid = np.unique(np.quantile(s, Q))[:: max(1, 300 // points)]
    return [_clean({"threshold": float(t), **{k: v for k, v in c.at(s >= t).items() if k in ("alerts_per_100bd", "sensitivity")}}) for t in grid]


def reliability(store, *, site, model, calibrator, bins=10):
    s, y, _ = store.cohort_arrays(model, store.pids(site, "cal"))
    p = calibrator(s)
    edges = np.unique(np.quantile(p, np.linspace(0, 1, bins + 1)))
    idx = np.clip(np.searchsorted(edges, p, side="right") - 1, 0, len(edges) - 2)
    cnt = np.bincount(idx)
    return [{"predicted": float(a), "observed": float(b)} for a, b in zip(np.bincount(idx, p) / cnt, np.bincount(idx, y) / cnt) if np.isfinite(a)]


def _clean(d):
    return {k: (None if isinstance(v, float) and not np.isfinite(v) else (float(v) if isinstance(v, (np.floating,)) else v)) for k, v in d.items()}
