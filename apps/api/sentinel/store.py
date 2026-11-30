"""Patient records, trained models, live inference and per-hour explanations.

Only calibration and test patients are loaded: training patients never reach the app.
Features are causal (hour t only sees rows <= t), so scoring a stay's rows in one batch gives the
same numbers as scoring hour by hour.
"""
import json
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[3]

import features as F  # noqa: E402
import lightgbm as lgb  # noqa: E402

OUT = ROOT / "out"
VITALS = {"hr": "HR", "map": "MAP", "sbp": "SBP", "spo2": "O2Sat", "rr": "Resp", "temp": "Temp"}
LABS = ["Lactate", "WBC", "Creatinine", "Platelets", "Bilirubin_total", "pH", "BUN", "Glucose"]
MODELS = {"lgbm_A": "LightGBM · trained at A", "lgbm_B": "LightGBM · trained at B"}

NAMES = {"HR": "Heart rate", "O2Sat": "SpO₂", "Temp": "Temperature", "SBP": "Systolic BP", "MAP": "Mean arterial pressure",
         "DBP": "Diastolic BP", "Resp": "Respiratory rate", "EtCO2": "End-tidal CO₂", "BaseExcess": "Base excess",
         "HCO3": "Bicarbonate", "FiO2": "FiO₂", "pH": "pH", "PaCO2": "PaCO₂", "SaO2": "SaO₂", "AST": "AST", "BUN": "BUN",
         "Alkalinephos": "Alkaline phosphatase", "Calcium": "Calcium", "Chloride": "Chloride", "Creatinine": "Creatinine",
         "Bilirubin_direct": "Direct bilirubin", "Glucose": "Glucose", "Lactate": "Lactate", "Magnesium": "Magnesium",
         "Phosphate": "Phosphate", "Potassium": "Potassium", "Bilirubin_total": "Bilirubin", "TroponinI": "Troponin I",
         "Hct": "Hematocrit", "Hgb": "Hemoglobin", "PTT": "PTT", "WBC": "White cell count", "Fibrinogen": "Fibrinogen",
         "Platelets": "Platelets", "Age": "Age", "Gender": "Sex", "HospAdmTime": "Hours since hospital admission",
         "ICULOS": "Hours in ICU", "shock_index": "Shock index (HR ÷ SBP)", "bun_cr": "BUN ÷ creatinine",
         "n_labs_6h": "Lab tests ordered in last 6 h"}
SUFFIX = {"_m": "{} measured this hour", "_tsl": "Hours since {} was measured", "_n": "How often {} is ordered",
          "_6hmean": "{}, 6 h average", "_6hmin": "{}, 6 h low", "_6hmax": "{}, 6 h high", "_6hstd": "{}, 6 h variability",
          "_d6": "{}, change over 6 h"}


def feature_label(col):
    for suf, tpl in SUFFIX.items():
        if col.endswith(suf):
            return tpl.format(NAMES[col[: -len(suf)]])
    return NAMES[col]


def _f(v, d=1):
    return None if v is None or not np.isfinite(v) else round(float(v), d)


class Store:
    def __init__(self):
        df = pd.read_parquet(ROOT / "data" / "hours.parquet")
        keep = df["split"].isin(["cal", "test"]).values
        X = pd.read_parquet(ROOT / "data" / "features.parquet")
        self.df = df[keep].reset_index(drop=True)
        self.X = X[keep].reset_index(drop=True)
        self.features = list(self.X.columns)
        self.labels = [feature_label(c) for c in self.features]
        self.mews = F.mews(self.df).values
        self.vit = self.df.groupby("pid", sort=False)[list(VITALS.values())].ffill()
        self.boosters = {m: lgb.Booster(model_file=str(OUT / f"{m}.txt")) for m in MODELS}
        pid = self.df["pid"].values
        starts = np.flatnonzero(np.r_[True, pid[1:] != pid[:-1]])
        ends = np.r_[starts[1:], len(pid)]
        self.rows = {int(pid[a]): (int(a), int(b)) for a, b in zip(starts, ends)}
        first = self.df.iloc[starts]
        self.patients = pd.DataFrame({"pid": first["pid"].values, "site": first["site"].values, "split": first["split"].values,
                                      "n": ends - starts}).set_index("pid")
        lab = self.df["SepsisLabel"].values
        self.onset = {}
        for p, (a, b) in self.rows.items():
            pos = np.flatnonzero(lab[a:b])
            self.onset[p] = int(pos[0]) + 6 if len(pos) else None   # labels are shifted 6 h early
        self._batch = {}
        self.results = json.loads((OUT / "results_data.json").read_text())
        self.evidence = json.loads((OUT / "evidence.json").read_text())

    # ---- cohorts -------------------------------------------------------------------------
    def pids(self, site, split):
        p = self.patients
        return p.index[(p.site == site) & (p.split == split)].to_numpy()

    def cohort_arrays(self, model, pids):
        """Raw scores, labels and patient ids for a set of patients (batch inference, cached per model+site+split)."""
        idx = np.concatenate([np.arange(*self.rows[int(p)]) for p in pids])
        return self.batch_scores(model)[idx], self.df["SepsisLabel"].values[idx], self.df["pid"].values[idx]

    def batch_scores(self, model):
        if model not in self._batch:
            self._batch[model] = self.boosters[model].predict(self.X)
        return self._batch[model]

    # ---- one stay --------------------------------------------------------------------------
    @lru_cache(maxsize=512)
    def score(self, model, pid):
        a, b = self.rows[pid]
        return self.boosters[model].predict(self.X.iloc[a:b])

    def demographics(self, pid):
        a, _ = self.rows[pid]
        r = self.df.iloc[a]
        return {"pid": pid, "site": r["site"], "age": int(r["Age"]), "sex": "M" if r["Gender"] == 1 else "F",
                "hosp_adm_h": _f(-r["HospAdmTime"], 0), "n": self.rows[pid][1] - a}

    def vitals(self, pid, upto):
        a, b = self.rows[pid]
        b = min(b, a + upto + 1)
        v = self.vit.iloc[a:b]
        out = {k: [_f(x, 1 if k == "temp" else 0) for x in v[c].values] for k, c in VITALS.items()}
        out["mews"] = [int(x) for x in self.mews[a:b]]
        return out

    def labs(self, pid, upto):
        a, b = self.rows[pid]
        b = min(b, a + upto + 1)
        g = self.df.iloc[a:b]
        return [{"hour": h, "name": c, "label": NAMES[c], "value": float(f"{v:.3g}")}
                for c in LABS for h, v in enumerate(g[c].values) if np.isfinite(v)]

    def explain(self, model, pid, hour, k=6):
        """SHAP values (LightGBM pred_contrib) for one hour of one stay, in log-odds."""
        a, _ = self.rows[pid]
        x = self.X.iloc[[a + hour]]
        c = self.boosters[model].predict(x, pred_contrib=True)[0]
        contrib, base = c[:-1], c[-1]
        vals = x.values[0]
        order = np.argsort(-contrib)

        def item(j):
            return {"feature": self.features[j], "label": self.labels[j], "value": _f(vals[j], 2), "contribution": round(float(contrib[j]), 3)}
        return {"base": round(float(base), 3), "logit": round(float(base + contrib.sum()), 3),
                "up": [item(j) for j in order[:k] if contrib[j] > 0],
                "down": [item(j) for j in order[::-1][:3] if contrib[j] < 0]}

    def mews_at(self, pid, hour):
        return int(self.mews[self.rows[pid][0] + hour])
