"""Challenge utility, alarm-budget operating points, calibrators.

All functions take flat per-hour arrays sorted by (patient, hour) plus a patient-id array.
"""
import numpy as np
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from scipy.optimize import minimize_scalar

# Challenge 2019 utility constants (evaluate_sepsis_score.py)
DT_EARLY, DT_OPT, DT_LATE = -12, -6, 3
U_FP, MIN_U_FN, MAX_U_TP = -0.05, -2.0, 1.0


class Cohort:
    """Precomputes everything per-hour that doesn't depend on the threshold."""

    def __init__(self, pid, label):
        pid = np.asarray(pid)
        label = np.asarray(label).astype(bool)
        self.n = len(pid)
        self.first = np.r_[True, pid[1:] != pid[:-1]]          # first hour of a stay
        starts = np.flatnonzero(self.first)
        self.pidx = np.cumsum(self.first) - 1                   # 0..P-1
        self.P = len(starts)
        t = np.arange(self.n) - starts[self.pidx]               # hour within stay
        septic_p = np.zeros(self.P, bool)
        np.logical_or.at(septic_p, self.pidx, label)
        # labels are already shifted 6h early, so t_sepsis = first positive hour + 6
        first_pos = np.full(self.P, np.inf)
        np.minimum.at(first_pos, self.pidx[label], t[label])
        t_sep = (first_pos - DT_OPT)[self.pidx]
        septic = septic_p[self.pidx]
        d = t - t_sep                                           # hours relative to onset

        # utility of predicting 1 / 0 at each hour (vectorised compute_prediction_utility)
        m1 = MAX_U_TP / (DT_OPT - DT_EARLY); b1 = -m1 * DT_EARLY
        m2 = -MAX_U_TP / (DT_LATE - DT_OPT); b2 = -m2 * DT_LATE
        m3 = MIN_U_FN / (DT_LATE - DT_OPT); b3 = -m3 * DT_OPT
        live = d <= DT_LATE
        u1 = np.where(septic, np.where(d <= DT_OPT, np.maximum(m1 * d + b1, U_FP), m2 * d + b2), U_FP)
        u0 = np.where(septic & (d > DT_OPT), m3 * d + b3, 0.0)
        self.u1, self.u0 = np.where(live, u1, 0), np.where(live, u0, 0)
        best = septic & (d >= DT_EARLY) & live
        self.u_best = np.where(best, self.u1, self.u0).sum()
        self.u_none = self.u0.sum()

        self.window = septic & (d >= DT_EARLY) & live           # hours where an alarm counts as a catch
        self.d = d
        self.septic_p = septic_p
        self.n_septic = septic_p.sum()
        self.bed_days = self.n / 24

    def at(self, alarm):
        """Operating-point metrics for a boolean per-hour alarm state."""
        alarm = np.asarray(alarm, bool)
        prev = np.r_[False, alarm[:-1]] & ~self.first
        n_alerts = (alarm & ~prev).sum()                        # an alert = rising edge
        hit = alarm & self.window
        caught = np.zeros(self.P, bool)
        np.logical_or.at(caught, self.pidx[hit], True)
        first_hit = np.full(self.P, np.inf)
        np.minimum.at(first_hit, self.pidx[hit], self.d[hit])
        lead = -first_hit[caught]
        n_caught = caught.sum()
        u = np.where(alarm, self.u1, self.u0).sum()
        return dict(
            alerts_per_100bd=100 * n_alerts / self.bed_days,
            sensitivity=n_caught / max(self.n_septic, 1),
            median_lead_h=float(np.median(lead)) if n_caught else np.nan,
            nna=n_alerts / n_caught if n_caught else np.inf,    # alerts per caught case
            utility=(u - self.u_none) / (self.u_best - self.u_none),
        )

    def alert_rate(self, alarm):
        prev = np.r_[False, alarm[:-1]] & ~self.first
        return 100 * (alarm & ~prev).sum() / self.bed_days


def budget_threshold(cohort, p, budget, grid=None):
    """Lowest threshold whose alert rate on this cohort stays within `budget` alerts / 100 bed-days."""
    if grid is None:
        grid = np.unique(np.quantile(p, np.linspace(0.5, 1, 400)))
    rates = np.array([cohort.alert_rate(p >= t) for t in grid])
    ok = np.flatnonzero(rates <= budget)
    return grid[ok[0]] if len(ok) else np.inf


# --- calibrators: fit(score, y) -> callable(score) -> prob ------------------------------

def _logit(p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def fit_temperature(s, y):
    z = _logit(s)
    def nll(logT):
        q = np.clip(1 / (1 + np.exp(-z / np.exp(logT))), 1e-7, 1 - 1e-7)
        return -np.mean(y * np.log(q) + (1 - y) * np.log(1 - q))
    T = np.exp(minimize_scalar(nll, bounds=(-3, 3), method="bounded").x)
    return lambda s: 1 / (1 + np.exp(-_logit(s) / T))


def fit_platt(s, y):
    lr = LogisticRegression(C=1e6).fit(_logit(s)[:, None], y)
    return lambda s: lr.predict_proba(_logit(s)[:, None])[:, 1]


def fit_isotonic(s, y):
    iso = IsotonicRegression(out_of_bounds="clip", y_min=0, y_max=1).fit(s, y)
    return iso.predict


CALIBRATORS = {"temperature": fit_temperature, "platt": fit_platt, "isotonic": fit_isotonic}


def ece(p, y, bins=15):
    edges = np.quantile(p, np.linspace(0, 1, bins + 1))
    idx = np.clip(np.searchsorted(edges, p, side="right") - 1, 0, bins - 1)
    w = np.bincount(idx, minlength=bins) / len(p)
    conf = np.bincount(idx, p, bins) / np.maximum(np.bincount(idx, minlength=bins), 1)
    acc = np.bincount(idx, y, bins) / np.maximum(np.bincount(idx, minlength=bins), 1)
    return float(np.sum(w * np.abs(conf - acc)))


if __name__ == "__main__":
    # self-check against a literal port of the official compute_prediction_utility
    def official(labels, preds):
        t_s = np.argmax(labels) - DT_OPT if labels.any() else np.inf
        m1 = 1 / 6; b1 = -m1 * -12; m2 = -1 / 9; b2 = -m2 * 3; m3 = -2 / 9; b3 = -m3 * -6
        u = 0.0
        for t in range(len(labels)):
            if t > t_s + DT_LATE:
                continue
            if labels.any() and preds[t]:
                u += max(m1 * (t - t_s) + b1, U_FP) if t <= t_s + DT_OPT else m2 * (t - t_s) + b2
            elif preds[t]:
                u += U_FP
            elif labels.any() and t > t_s + DT_OPT:
                u += m3 * (t - t_s) + b3
        return u

    rng = np.random.default_rng(0)
    pid, lab, pred = [], [], []
    for i in range(300):
        n = rng.integers(5, 60)
        l = np.zeros(n, int)
        if rng.random() < 0.3:
            l[rng.integers(0, n):] = 1
        pid += [i] * n; lab.append(l); pred.append(rng.random(n) < 0.3)
    c = Cohort(np.array(pid), np.concatenate(lab))
    ref = sum(official(l, p) for l, p in zip(lab, pred))
    got = np.where(np.concatenate(pred), c.u1, c.u0).sum()
    assert np.isclose(ref, got), (ref, got)
    assert np.isclose(c.at(np.zeros(c.n, bool))["utility"], 0)
    alarm = np.array([0, 1, 1, 1, 0, 1, 1], bool)
    c2 = Cohort(np.array([0, 0, 0, 1, 1, 1, 1]), np.zeros(7))
    assert c2.at(alarm)["alerts_per_100bd"] == 100 * 3 / (7 / 24)   # edge at 1, at stay start 3, at 5
    print("ok", ref, got)
