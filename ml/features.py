"""Load the PhysioNet 2019 .psv files and build causal per-hour features.

Every feature at hour t uses only rows <= t of the same stay.
"""
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
CACHE = ROOT / "data" / "hours.parquet"

VITALS = ["HR", "O2Sat", "Temp", "SBP", "MAP", "DBP", "Resp"]
LABS = ["EtCO2", "BaseExcess", "HCO3", "FiO2", "pH", "PaCO2", "SaO2", "AST", "BUN", "Alkalinephos",
        "Calcium", "Chloride", "Creatinine", "Bilirubin_direct", "Glucose", "Lactate", "Magnesium",
        "Phosphate", "Potassium", "Bilirubin_total", "TroponinI", "Hct", "Hgb", "PTT", "WBC",
        "Fibrinogen", "Platelets"]
MEAS = VITALS + LABS
# Unit1/Unit2 are dropped on purpose: they encode hospital-specific ward layout.
STATIC = ["Age", "Gender", "HospAdmTime", "ICULOS"]


def load():
    if CACHE.exists():
        return pd.read_parquet(CACHE)
    frames = []
    for site in "AB":
        for i, f in enumerate(sorted((RAW / f"training_set{site}").glob("*.psv"))):
            d = pd.read_csv(f, sep="|")
            d.insert(0, "pid", int(f.stem[1:]))
            d.insert(1, "site", site)
            d.insert(2, "hour", np.arange(len(d)))
            frames.append(d)
    df = pd.concat(frames, ignore_index=True).sort_values(["pid", "hour"], ignore_index=True)
    df["split"] = _split(df)
    df.to_parquet(CACHE)
    return df


def _split(df, seed=0):
    """Patient-level 60/20/20 train/cal/test within each site, stratified by sepsis."""
    pat = df.groupby("pid").agg(site=("site", "first"), septic=("SepsisLabel", "max"))
    rng = np.random.default_rng(seed)
    out = {}
    for _, g in pat.groupby(["site", "septic"]):
        ids = rng.permutation(g.index.values)
        a, b = int(0.6 * len(ids)), int(0.8 * len(ids))
        out.update({p: s for s, chunk in [("train", ids[:a]), ("cal", ids[a:b]), ("test", ids[b:])] for p in chunk})
    return df["pid"].map(out).values


def build(df):
    """Feature frame (float32), aligned row-for-row with df."""
    g = df.groupby("pid", sort=False)
    X = {}
    meas = df[MEAS]
    mask = meas.notna()
    ffill = g[MEAS].ffill()
    # hour of last measurement, carried forward -> time since last measurement
    last = pd.DataFrame(np.where(mask, df["hour"].values[:, None], np.nan), columns=MEAS).groupby(df["pid"].values).ffill()
    tsl = df["hour"].values[:, None] - last
    count = mask.astype(np.int16).groupby(df["pid"].values).cumsum()
    for c in MEAS:
        X[c] = ffill[c]
        X[f"{c}_m"] = mask[c]
        X[f"{c}_tsl"] = tsl[c]
        X[f"{c}_n"] = count[c] / (df["hour"] + 1)       # ordering frequency so far
    for c in STATIC:
        X[c] = df[c]
    # short-window vital trends
    v = ffill[VITALS].groupby(df["pid"].values)
    roll = v.rolling(6, min_periods=1)
    for stat in ["mean", "min", "max", "std"]:
        r = getattr(roll, stat)().reset_index(level=0, drop=True).sort_index()
        for c in VITALS:
            X[f"{c}_6h{stat}"] = r[c]
    d6 = ffill[VITALS] - v.shift(6)
    for c in VITALS:
        X[f"{c}_d6"] = d6[c]
    X["shock_index"] = ffill["HR"] / ffill["SBP"]
    X["bun_cr"] = ffill["BUN"] / ffill["Creatinine"]
    X["n_labs_6h"] = mask[LABS].sum(axis=1).groupby(df["pid"].values).rolling(6, min_periods=1).sum().reset_index(level=0, drop=True).sort_index()
    return pd.DataFrame(X).astype(np.float32)


def qsofa(df):
    """qSOFA without mentation (GCS is not in this dataset): RR>=22, SBP<=100. Range 0-2."""
    f = df.groupby("pid", sort=False)[["Resp", "SBP"]].ffill()
    return (f["Resp"] >= 22).astype(int) + (f["SBP"] <= 100).astype(int)


def mews(df):
    """MEWS without AVPU (not recorded). Range 0-11."""
    f = df.groupby("pid", sort=False)[["SBP", "HR", "Resp", "Temp"]].ffill()
    f = f.fillna({"SBP": 120, "HR": 80, "Resp": 12, "Temp": 37})   # unmeasured scores as normal
    sbp, hr, rr, t = f["SBP"], f["HR"], f["Resp"], f["Temp"]
    s = np.select([sbp <= 70, sbp <= 80, sbp <= 100, sbp < 200], [3, 2, 1, 0], 2)
    s = s + np.select([hr < 40, hr <= 50, hr <= 100, hr <= 110, hr < 130], [2, 1, 0, 1, 2], 3)
    s = s + np.select([rr < 9, rr <= 14, rr <= 20, rr <= 29], [2, 0, 1, 2], 3)
    s = s + np.select([t < 35, t < 38.5], [2, 0], 2)
    return pd.Series(s, index=df.index)


if __name__ == "__main__":
    df = load()
    print(df.groupby("site").agg(patients=("pid", "nunique"), hours=("pid", "size"), pos_hours=("SepsisLabel", "mean")))
    print(df.groupby(["site", "split"]).pid.nunique().unstack())
    toy = pd.DataFrame({"pid": [1, 1, 1, 2], "hour": [0, 1, 2, 0], **{c: np.nan for c in MEAS + STATIC}})
    toy.loc[0, "HR"] = 80; toy.loc[3, "HR"] = 120
    X = build(toy)
    assert X["HR"].tolist() == [80, 80, 80, 120] and X["HR_tsl"].tolist() == [0, 1, 2, 0]
    assert X["HR_m"].tolist() == [1, 0, 0, 1], "masks must not leak across stays"
    print("features ok:", X.shape[1])
