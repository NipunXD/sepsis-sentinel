"""Train LightGBM and GRU on each hospital; write raw hourly scores for every row of both sites.

Output: out/scores.parquet with columns lgbm_A, lgbm_B, gru_A, gru_B (model trained on site X).
Scores are class-weighted model outputs, i.e. deliberately *not* probabilities yet.
"""
from pathlib import Path
import numpy as np
import pandas as pd
import sys

import features as F

OUT = F.ROOT / "out"
FEAT_CACHE = F.ROOT / "data" / "features.parquet"
# LightGBM and PyTorch each ship an OpenMP runtime; loading both in one process segfaults on macOS.
# So each model family runs in its own process: `python train.py lgbm`, then `python train.py gru`.


def early_stop_split(pids, seed=0):
    """Hold 10% of training patients out for early stopping, so the calibration split stays untouched."""
    u = np.unique(pids)
    val = np.random.default_rng(seed).choice(u, len(u) // 10, replace=False)
    return np.isin(pids, val)


def train_lgbm(X, y, pid):
    import lightgbm as lgb
    v = early_stop_split(pid)
    params = dict(objective="binary", learning_rate=0.05, num_leaves=63, min_data_in_leaf=200,
                  feature_fraction=0.8, bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0,
                  scale_pos_weight=(1 - y.mean()) / y.mean(), metric="average_precision",
                  verbose=-1, num_threads=8, seed=0)
    m = lgb.train(params, lgb.Dataset(X[~v], y[~v]), 2000, valid_sets=[lgb.Dataset(X[v], y[v])],
                  callbacks=[lgb.early_stopping(100, verbose=False)])
    print(f"  lgbm: {m.best_iteration} trees, val AUPRC {m.best_score['valid_0']['average_precision']:.3f}")
    return m


def main(kind):
    df = F.load()
    if FEAT_CACHE.exists():
        X = pd.read_parquet(FEAT_CACHE)
    else:
        X = F.build(df)
        X.to_parquet(FEAT_CACHE)
    y = df["SepsisLabel"].values.astype(np.float32)
    pid = df["pid"].values
    OUT.mkdir(exist_ok=True)
    path = OUT / "scores.parquet"
    scores = pd.read_parquet(path) if path.exists() else pd.DataFrame(index=df.index)
    for site in "AB":
        tr = ((df["site"] == site) & (df["split"] == "train")).values
        print(f"site {site}: {tr.sum()} training hours")
        if kind == "lgbm":
            m = train_lgbm(X[tr], y[tr], pid[tr])
            scores[f"lgbm_{site}"] = m.predict(X, num_threads=8)
            m.save_model(OUT / f"lgbm_{site}.txt")
            scores.to_parquet(path)
            continue
        import gru
        G = X[gru.GRU_COLS].copy()
        tsl = [f"{c}_tsl" for c in F.MEAS]
        G[tsl] = np.log1p(G[tsl])
        mu, sd = G[tr].mean(), G[tr].std().replace(0, 1)
        Z = ((G - mu) / sd).fillna(0).values.astype(np.float32)
        g = gru.train_gru(Z[tr], y[tr], pid[tr])
        scores[f"gru_{site}"] = gru.predict_gru(g, gru.to_seqs(Z, y, pid))
        gru.torch.save(g.state_dict(), OUT / f"gru_{site}.pt")
        scores.to_parquet(path)


if __name__ == "__main__":
    main(sys.argv[1])
