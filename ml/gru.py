"""Causal GRU over the masked hourly sequence (values, missingness masks, time since last measurement)."""
import numpy as np
import torch
from torch import nn
from sklearn.metrics import average_precision_score

import features as F
from train import early_stop_split

torch.manual_seed(0)
torch.set_num_threads(8)

GRU_COLS = F.MEAS + [f"{c}_m" for c in F.MEAS] + [f"{c}_tsl" for c in F.MEAS] + F.STATIC


class GRU(nn.Module):
    def __init__(self, d_in, h=64):
        super().__init__()
        self.inp = nn.Sequential(nn.Linear(d_in, h), nn.ReLU())
        self.gru = nn.GRU(h, h, batch_first=True)          # unidirectional: causal by construction
        self.out = nn.Sequential(nn.Dropout(0.2), nn.Linear(h, 1))

    def forward(self, x):
        return self.out(self.gru(self.inp(x))[0]).squeeze(-1)


def to_seqs(Z, y, pid):
    starts = np.flatnonzero(np.r_[True, pid[1:] != pid[:-1]])
    ends = np.r_[starts[1:], len(pid)]
    return [(torch.from_numpy(Z[a:b]), torch.from_numpy(y[a:b])) for a, b in zip(starts, ends)]


def batches(seqs, size, rng=None):
    order = np.argsort([len(s[0]) for s in seqs], kind="stable")      # length-bucketed -> little padding
    chunks = [order[i:i + size] for i in range(0, len(order), size)]
    if rng is not None:
        rng.shuffle(chunks)
    for c in chunks:
        xs, ys = zip(*(seqs[i] for i in c))
        x = nn.utils.rnn.pad_sequence(xs, batch_first=True)
        yy = nn.utils.rnn.pad_sequence(ys, batch_first=True, padding_value=-1)
        yield c, x, yy


def predict_gru(model, seqs):
    model.eval()
    out = [None] * len(seqs)
    with torch.no_grad():
        for idx, x, _ in batches(seqs, 256):
            p = torch.sigmoid(model(x)).numpy()
            for j, i in enumerate(idx):
                out[i] = p[j, :len(seqs[i][0])]
    return np.concatenate(out)


def train_gru(Z, y, pid, epochs=60, patience=6):
    v = early_stop_split(pid)
    tr, va = to_seqs(Z[~v], y[~v], pid[~v]), to_seqs(Z[v], y[v], pid[v])
    model = GRU(Z.shape[1])
    opt = torch.optim.Adam(model.parameters(), lr=1e-3)
    pos_w = torch.tensor((1 - y.mean()) / y.mean())
    rng = np.random.default_rng(0)
    best, best_state, bad = -1, None, 0
    for ep in range(epochs):
        model.train()
        for _, x, yy in batches(tr, 64, rng):
            m = yy >= 0
            loss = nn.functional.binary_cross_entropy_with_logits(model(x)[m], yy[m], pos_weight=pos_w)
            opt.zero_grad(); loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
        ap = average_precision_score(y[v], predict_gru(model, va))
        print(f"  gru epoch {ep}: val AUPRC {ap:.3f}")
        if ap > best:
            best, best_state, bad = ap, {k: t.clone() for k, t in model.state_dict().items()}, 0
        else:
            bad += 1
            if bad >= patience:
                break
    model.load_state_dict(best_state)
    return model


