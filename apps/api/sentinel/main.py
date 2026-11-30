"""Sepsis Sentinel API.

    cd apps/api && ../../.venv/bin/uvicorn sentinel.main:app --port 8100
"""
import asyncio
import json
import logging
import time
from contextlib import asynccontextmanager
from dataclasses import asdict

import numpy as np
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sklearn.metrics import average_precision_score, roc_auc_score

from .db import DB
from .engine import SPEEDS, Ward
from .handoff import write_note
from .policy import Policy, fit, reliability, tradeoff_curve
from .store import MODELS, ROOT, Store

from metrics import ece, fit_isotonic  # noqa: E402  (ml/ is on sys.path via store)

log = logging.getLogger("sentinel")

USERS = {
    "mehta": {"name": "Dr. A. Mehta", "role": "intensivist", "title": "Intensivist · unit medical lead"},
    "iyer": {"name": "R. Iyer", "role": "nurse", "title": "ICU charge nurse"},
    "rao": {"name": "S. Rao", "role": "informatics", "title": "Clinical informatics"},
}
CAN = {"alert": {"intensivist", "nurse"}, "propose": {"informatics"}, "approve": {"intensivist"}}
SITES = {"A": "Hospital A · ICU", "B": "Hospital B · ICU"}
DISMISS_REASONS = ["Known non-infectious cause", "Already on sepsis treatment", "Measurement artefact", "Comfort care", "Other"]


class Service:
    def __init__(self):
        self.store = Store()
        self.db = DB(ROOT / "data" / "sentinel.db")
        self.policies: dict[str, list[Policy]] = {s: [] for s in SITES}
        self._cal = {}
        self._curves = {}
        for r in self.db.q("select site, body from policies order by site, version"):
            self.policies[r["site"]].append(Policy(**json.loads(r["body"])))
        defaults = {"A": ("live", "Initial deployment at the hospital the model was developed at."),
                    "B": ("shadow", "Hospital A's model and threshold, running silently while hospital B is validated.")}
        for site, (status, note) in defaults.items():
            if not self.policies[site]:
                self.add_policy(site, model="lgbm_A", budget=20, watch_x=3, fit_site="A", fit_n=None, status=status,
                                target_status=status, created_by="system", approved_by="system", note=note)
                self.db.audit("system", "policy.deployed", site, version=1, status=status, model="lgbm_A", budget=20)
        # the replay restarts with the server; policies and the audit log persist
        self.db.x("delete from alerts")
        self.db.x("delete from outcomes")
        self.wards = {s: Ward(self.store, self.db, s, self.active) for s in SITES}

    def add_policy(self, site, *, model, budget, watch_x, fit_site, fit_n, status, target_status, created_by, note="", approved_by=None):
        thr, thr_w, cal, proj = fit(self.store, site=site, model=model, budget=budget, watch_x=watch_x, fit_site=fit_site, fit_n=fit_n)
        version = 1 + max((p.version for p in self.policies[site]), default=0)
        p = Policy(site=site, version=version, model=model, budget=budget, watch_x=watch_x, fit_site=fit_site, fit_n=fit_n,
                   threshold=thr, watch_threshold=thr_w, status=status, target_status=target_status, created_by=created_by,
                   approved_by=approved_by, note=note, projected=proj)
        self.policies[site].append(p)
        self._cal[site, version] = cal
        self.save(p)
        return p

    def save(self, p):
        self.db.x("insert or replace into policies values (?,?,?)", (p.site, p.version, json.dumps(asdict(p))))

    def calibrator(self, p):
        if (p.site, p.version) not in self._cal:
            self._cal[p.site, p.version] = fit(self.store, site=p.site, model=p.model, budget=p.budget, watch_x=p.watch_x,
                                               fit_site=p.fit_site, fit_n=p.fit_n)[2]
        return self._cal[p.site, p.version]

    def active(self, site):
        p = next(p for p in reversed(self.policies[site]) if p.status in ("live", "shadow"))
        return p, self.calibrator(p)

    def policy(self, site, version):
        p = next((p for p in self.policies[site] if p.version == version), None)
        if p is None:
            raise HTTPException(404, f"Hospital {site} has no policy version {version}.")
        return p


S: Service | None = None


async def clock():
    while True:
        await asyncio.sleep(0.05)
        now = time.monotonic()
        for w in S.wards.values():
            if w.playing and w.t < w.end and now - w.last >= 1 / w.speed:
                w.last = now
                try:
                    w.tick()
                except Exception:
                    log.exception("tick failed at hospital %s", w.site)


@asynccontextmanager
async def lifespan(app):
    global S
    S = Service()
    task = asyncio.create_task(clock())
    yield
    task.cancel()


app = FastAPI(title="Sepsis Sentinel", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:3100", "http://127.0.0.1:3100"],
                   allow_methods=["*"], allow_headers=["*"])


# ---- people ---------------------------------------------------------------------------------------
def user(x_user: str = Header("rao")):
    if x_user not in USERS:
        raise HTTPException(401, "Unknown user.")
    return {"id": x_user, **USERS[x_user]}


def need(u, perm, doing):
    if u["role"] not in CAN[perm]:
        allowed = ", ".join(sorted(x["title"] for x in USERS.values() if x["role"] in CAN[perm]))
        raise HTTPException(403, f"{u['title']} cannot {doing}. Allowed: {allowed}.")


def ward_of(site):
    if site not in SITES:
        raise HTTPException(404, f"No hospital {site}.")
    return S.wards[site]


def clock_label(t):
    return f"Day {t // 24 + 1} · {t % 24:02d}:00"


@app.get("/api/meta")
def meta():
    return {"users": [{"id": k, **v} for k, v in USERS.items()], "sites": SITES, "speeds": SPEEDS,
            "models": MODELS, "dismiss_reasons": DISMISS_REASONS}


@app.get("/api/llm")
async def llm_status():
    from .handoff import LMSTUDIO, MODEL
    import httpx
    try:
        async with httpx.AsyncClient(timeout=1.5) as c:
            ids = [m["id"] for m in (await c.get(f"{LMSTUDIO}/models")).json()["data"]]
        return {"reachable": True, "model": MODEL, "loaded": MODEL in ids}
    except Exception:
        return {"reachable": False, "model": MODEL, "loaded": False}


@app.get("/api/health")
def health():
    return {"ok": True, "audit": S.db.verify_audit()}


# ---- wards ----------------------------------------------------------------------------------------
def policy_view(site):
    p, cal = S.active(site)
    return p.public(cal)


@app.get("/api/sites")
def sites():
    out = []
    for s, name in SITES.items():
        w = S.wards[s]
        out.append({"site": s, "name": name, "t": w.t, "clock": clock_label(w.t), "playing": w.playing, "speed": w.speed,
                    "policy": policy_view(s), "stats": w.stats(),
                    "open_alerts": S.db.q("select count(*) n from alerts where site=? and status='open' and shadow=0", (s,))[0]["n"],
                    "pending_policies": sum(p.status == "proposed" for p in S.policies[s])})
    return out


@app.get("/api/sites/{site}/ward")
def ward(site: str):
    w = ward_of(site)
    return {**w.snapshot(), "name": SITES[site], "clock": clock_label(w.t), "policy": policy_view(site)}


class ClockIn(BaseModel):
    playing: bool | None = None
    speed: float | None = None
    reset: bool = False


@app.post("/api/sites/{site}/clock")
def set_clock(site: str, body: ClockIn, u=Depends(user)):
    w = ward_of(site)
    if body.speed is not None:
        w.speed = body.speed
    if body.playing is not None:
        w.playing = body.playing
    if body.reset:
        w.reset()
        S.db.audit(u["name"], "ward.reset", site)
    return {"t": w.t, "playing": w.playing, "speed": w.speed}


@app.get("/api/sites/{site}/stream")
async def stream(site: str):
    w = ward_of(site)

    async def gen():
        q: asyncio.Queue = asyncio.Queue()
        w.subscribers.add(q)
        try:
            yield "retry: 2000\n\n"
            while True:
                try:
                    msg = await asyncio.wait_for(q.get(), 15)
                    yield f"data: {json.dumps(msg)}\n\n"
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        finally:
            w.subscribers.discard(q)
    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ---- alerts ---------------------------------------------------------------------------------------
@app.get("/api/alerts")
def alerts(site: str, status: str = "open", shadow: bool = False, limit: int = 200):
    w = ward_of(site)
    where, args = ["site=?"], [site]
    if status == "open":
        where.append("status='open'")
    elif status == "closed":
        where.append("status!='open'")
    if not shadow:
        where.append("shadow=0")
    rows = S.db.q(f"select * from alerts where {' and '.join(where)} order by id desc limit ?", (*args, limit))
    for r in rows:
        d = S.store.demographics(r["pid"])
        r.update(age=d["age"], sex=d["sex"], drivers=json.loads(r["drivers"]), clock=clock_label(r["ward_hour"]),
                 age_h=w.t - r["ward_hour"], septic=S.store.onset[r["pid"]] is not None and w.hour_of(r["pid"]) is not None
                 and w.hour_of(r["pid"]) >= S.store.onset[r["pid"]])
    return rows


class AlertAction(BaseModel):
    action: str
    reason: str | None = None


@app.post("/api/alerts/{aid}")
def act_on_alert(aid: int, body: AlertAction, u=Depends(user)):
    need(u, "alert", "respond to alerts")
    rows = S.db.q("select * from alerts where id=?", (aid,))
    if not rows:
        raise HTTPException(404, "No such alert.")
    a = rows[0]
    if body.action not in ("acknowledge", "escalate", "dismiss"):
        raise HTTPException(422, "Action must be acknowledge, escalate or dismiss.")
    if body.action == "dismiss" and not body.reason:
        raise HTTPException(422, "Give a reason to dismiss an alert.")
    status = {"acknowledge": "acknowledged", "escalate": "escalated", "dismiss": "dismissed"}[body.action]
    reason = body.reason or {"acknowledge": "Reviewed at bedside", "escalate": "Sepsis bundle started"}[body.action]
    S.db.x("update alerts set status=?, reason=?, actor=?, acted_hour=? where id=?", (status, reason, u["name"], S.wards[a["site"]].t, aid))
    S.db.audit(u["name"], f"alert.{status}", a["site"], alert=aid, bed=a["bed"], patient=a["pid"], reason=reason)
    return {"id": aid, "status": status}


# ---- patients -------------------------------------------------------------------------------------
def admitted(pid):
    if pid not in S.store.rows:
        raise HTTPException(404, "No such patient.")
    site = S.store.patients.loc[pid, "site"]
    w = S.wards[site]
    h = w.hour_of(pid)
    if h is None:
        raise HTTPException(404, "This patient has not been admitted yet.")
    return site, w, h


@app.get("/api/patients/{pid}")
def patient(pid: int):
    site, w, h = admitted(pid)
    p, cal = S.active(site)
    score = S.store.score(p.model, pid)[: h + 1]
    _, bed, start, n = w.by_pid[pid]
    onset = S.store.onset[pid]
    return {
        **S.store.demographics(pid), "site": site, "bed": bed + 1, "hour": h, "admitted_clock": clock_label(max(0, start)),
        "discharged": w.t > start + n - 1, "risk": [round(float(x), 5) for x in cal(score)],
        "state": ["stable", "watch", "alarm"][int(score[h] >= p.watch_threshold) + int(score[h] >= p.threshold)],
        "alarm_hours": [int(i) for i in np.flatnonzero(score >= p.threshold)],
        "vitals": S.store.vitals(pid, h), "labs": S.store.labs(pid, h),
        "alerts": S.db.q("select id, stay_hour, risk, status, reason, actor, shadow from alerts where pid=? order by id", (pid,)),
        "onset": onset if onset is not None and onset <= h else None, "policy": p.public(cal),
    }


@app.get("/api/patients/{pid}/explain")
def explain(pid: int, hour: int | None = None):
    site, _, h = admitted(pid)
    hour = h if hour is None else min(max(0, hour), h)
    p, cal = S.active(site)
    return {"hour": hour, "risk": float(cal([S.store.score(p.model, pid)[hour]])[0]), "model": p.model,
            **S.store.explain(p.model, pid, hour)}


@app.post("/api/patients/{pid}/handoff")
async def handoff(pid: int, u=Depends(user)):
    site, w, h = admitted(pid)
    p, cal = S.active(site)
    v = S.store.vitals(pid, h)
    latest = {k: v[k][-1] for k in ("hr", "map", "sbp", "rr", "spo2", "temp")}
    delta = None
    if h >= 6 and all(v[k][-1] is not None and v[k][-7] is not None for k in ("hr", "map", "rr")):
        delta = {k: int(v[k][-1] - v[k][-7]) for k in ("hr", "map", "rr")}
    labs, seen = [], set()
    for l in sorted(S.store.labs(pid, h), key=lambda l: -l["hour"]):
        if l["hour"] >= h - 24 and l["name"] not in seen:
            seen.add(l["name"])
            labs.append(l)
    score = S.store.score(p.model, pid)[h]
    chart = {"demographics": S.store.demographics(pid), "bed": w.by_pid[pid][1] + 1, "hour": h, "latest": latest, "delta": delta,
             "mews": v["mews"][-1], "recent_labs": labs, "risk": float(cal([score])[0]),
             "threshold_p": float(cal([p.threshold])[0]),
             "state": "alarm" if score >= p.threshold else "watch" if score >= p.watch_threshold else "below watch",
             "drivers": S.store.explain(p.model, pid, h, k=4)["up"],
             "n_alerts": S.db.q("select count(*) n from alerts where pid=?", (pid,))[0]["n"]}
    note = await write_note(chart)
    S.db.audit(u["name"], "handoff.generated", site, patient=pid, source=note["source"])
    return note


# ---- policy ---------------------------------------------------------------------------------------
class PolicyIn(BaseModel):
    model: str
    budget: float
    watch_x: float = 3
    fit_site: str
    fit_n: int | None = None
    target_status: str = "live"
    note: str = ""


@app.get("/api/sites/{site}/policies")
def policies(site: str):
    ward_of(site)
    return [p.public(S.calibrator(p) if p.status in ("live", "shadow", "proposed") else None) for p in reversed(S.policies[site])]


@app.post("/api/sites/{site}/policy/preview")
def preview(site: str, body: PolicyIn):
    ward_of(site)
    if body.model not in MODELS:
        raise HTTPException(422, "Unknown model.")
    thr, thr_w, cal, proj = fit(S.store, site=site, model=body.model, budget=body.budget, watch_x=body.watch_x,
                                fit_site=body.fit_site, fit_n=body.fit_n)
    return {"threshold_p": float(cal([thr])[0]), "watch_threshold_p": float(cal([thr_w])[0]), "projected": proj,
            "reliability": reliability(S.store, site=site, model=body.model, calibrator=cal)}


@app.get("/api/sites/{site}/tradeoff")
def tradeoff(site: str, model: str):
    ward_of(site)
    if (site, model) not in S._curves:
        S._curves[site, model] = tradeoff_curve(S.store, site=site, model=model)
    return S._curves[site, model]


@app.post("/api/sites/{site}/policy/propose")
def propose(site: str, body: PolicyIn, u=Depends(user)):
    need(u, "propose", "propose alarm policies")
    ward_of(site)
    if body.target_status not in ("live", "shadow"):
        raise HTTPException(422, "A policy goes live or runs in shadow mode.")
    p = S.add_policy(site, model=body.model, budget=body.budget, watch_x=body.watch_x, fit_site=body.fit_site, fit_n=body.fit_n,
                     status="proposed", target_status=body.target_status, created_by=u["name"], note=body.note)
    S.db.audit(u["name"], "policy.proposed", site, version=p.version, model=p.model, budget=p.budget, fit_site=p.fit_site,
               fit_n=p.fit_n, target_status=p.target_status)
    return p.public(S.calibrator(p))


@app.post("/api/sites/{site}/policy/{version}/approve")
def approve(site: str, version: int, u=Depends(user)):
    need(u, "approve", "approve alarm policies")
    p = S.policy(site, version)
    if p.status != "proposed":
        raise HTTPException(409, f"Version {version} is {p.status}, not awaiting approval.")
    if p.created_by == u["name"]:
        raise HTTPException(403, "The person who proposed a policy cannot approve it.")
    old, _ = S.active(site)
    old.status = "superseded"
    p.status, p.approved_by = p.target_status, u["name"]
    S.save(old)
    S.save(p)
    S.db.audit(u["name"], "policy.approved", site, version=version, replaces=old.version, status=p.status)
    return p.public(S.calibrator(p))


@app.post("/api/sites/{site}/policy/{version}/reject")
def reject(site: str, version: int, u=Depends(user)):
    need(u, "approve", "reject alarm policies")
    p = S.policy(site, version)
    if p.status != "proposed":
        raise HTTPException(409, f"Version {version} is {p.status}, not awaiting approval.")
    p.status, p.approved_by = "rejected", u["name"]
    S.save(p)
    S.db.audit(u["name"], "policy.rejected", site, version=version)
    return p.public()


# ---- onboarding -----------------------------------------------------------------------------------
@app.get("/api/sites/{site}/onboarding")
def onboarding(site: str):
    w = ward_of(site)
    p, cal = S.active(site)
    home = p.model[-1]
    hs, hy, _ = S.store.cohort_arrays(p.model, S.store.pids(home, "cal"))
    ts, ty, _ = S.store.cohort_arrays(p.model, S.store.pids(site, "cal"))
    # local recalibration, cross-fitted: fit on half the site's labelled patients, judge on the other half
    pool = S.store.pids(site, "cal")
    half = np.random.default_rng(0).permutation(pool)
    fs, fy, _ = S.store.cohort_arrays(p.model, half[: len(half) // 2])
    es, ey, _ = S.store.cohort_arrays(p.model, half[len(half) // 2:])
    local_cal = fit_isotonic(fs, fy)
    study = [r for r in S.store.results["recalibration"]
             if r["model"] == "lgbm" and r["train"] == home and r["test"] == site]
    lo, hi = 0.75 * 20, 1.25 * 20
    rec = next((r["n"] for r in study if r["alerts@20 p10"] >= lo and r["alerts@20 p90"] <= hi), None)
    return {
        "site": site, "home": home, "model": p.model, "policy": p.public(cal), "transferred": home != site,
        "discrimination": {"home": {"auroc": roc_auc_score(hy, hs), "auprc": average_precision_score(hy, hs), "prevalence": float(hy.mean())},
                           "here": {"auroc": roc_auc_score(ty, ts), "auprc": average_precision_score(ty, ts), "prevalence": float(ty.mean())}},
        "calibration": {"ece_current": ece(cal(es), ey), "ece_local": ece(local_cal(es), ey), "judged_on": int(len(half) - len(half) // 2),
                        "current": reliability(S.store, site=site, model=p.model, calibrator=cal),
                        "local": reliability(S.store, site=site, model=p.model, calibrator=local_cal)},
        "study": study, "recommended_n": rec, "shadow": w.stats() if p.status == "shadow" else None,
        "local_patients_available": int(len(S.store.pids(site, "cal"))),
    }


# ---- evaluation, models, audit ------------------------------------------------------------------
def _metric(label, value, fmt, threshold=None, op=None, note=None):
    ok = None if threshold is None else (value >= threshold if op == ">=" else value <= threshold)
    return {"label": label, "value": value, "fmt": fmt, "threshold": threshold, "op": op, "pass": ok, "note": note}


@app.get("/api/evaluation")
def evaluation():
    R = S.store.results
    d = {(r["model"], r["train"], r["test"]): r for r in R["discrimination"]}
    c = {(r["model"], r["train"], r["test"], r["calibration"]): r for r in R["calibration"]}
    ops = [r for r in R["operating_points"] if r["budget"] == 20]
    op = {(r["method"], r["model"], r["train"], r["test"]): r for r in R["operating_points"] if r["budget"] in (20, None)}
    dec = {(r["model"], r["train"], r["test"]): r for r in R["decomposition"] if r["budget"] == 20}
    rec = {(r["model"], r["train"], r["test"], r["n"]): r for r in R["recalibration"]}
    suites = [
        {"name": "Discrimination", "about": "How well the model ranks septic hours above the rest, on test patients at the hospital it was trained at.",
         "metrics": [_metric(f"AUROC · {m.upper()} at {s}", d[m, s, s]["auroc"], "3f", 0.78, ">=",
                             f"95% CI {d[m, s, s]['auroc_lo']:.3f}–{d[m, s, s]['auroc_hi']:.3f}") for m in ("lgbm", "gru") for s in "AB"]
         + [_metric(f"AUPRC · LGBM at {s}", d["lgbm", s, s]["auprc"], "3f", note=f"{d['lgbm', s, s]['auprc'] / c['lgbm', s, s, 'raw']['prevalence']:.1f}× the base rate") for s in "AB"]
         + [_metric(f"AUROC · MEWS at {s}", d["mews", "-", s]["auroc"], "3f", note="bedside score baseline") for s in "AB"]},
        {"name": "Calibration", "about": "Whether a printed risk of 5% means 5%. Hourly expected calibration error on test patients.",
         "metrics": [_metric(f"ECE · LGBM at {s}, isotonic", c["lgbm", s, s, f"isotonic ({s})"]["ece"], "4f", 0.005, "<=") for s in "AB"]
         + [_metric(f"ECE · GRU at {s}, isotonic", c["gru", s, s, f"isotonic ({s})"]["ece"], "4f", 0.005, "<=") for s in "AB"]
         + [_metric(f"ECE · LGBM at {s}, temperature only", c["lgbm", s, s, f"temperature ({s})"]["ece"], "4f",
                    note="temperature cannot undo class weighting") for s in "AB"]},
        {"name": "Alarm budget", "about": "Held to 20 alerts per 100 bed-days on calibration patients, what happens on test patients.",
         "metrics": [_metric(f"Alerts / 100 bed-days · LGBM at {s}", op["calibrated + budget", "lgbm", s, s]["alerts_per_100bd"], "1f", 23, "<=",
                             "budget 20, tolerance +15%") for s in "AB"]
         + [_metric(f"Septic caught · LGBM at {s}", op["calibrated + budget", "lgbm", s, s]["sensitivity"], "pct", 0.45, ">=") for s in "AB"]
         + [_metric(f"Septic caught · MEWS at {s}, same budget", next(r for r in ops if r["method"] == "MEWS at budget" and r["test"] == s)["sensitivity"], "pct",
                    note="baseline") for s in "AB"]
         + [_metric(f"Alerts / 100 bed-days · 0.5 cut-off at {s}", op["uncalibrated @0.5", "lgbm", s, s]["alerts_per_100bd"], "1f",
                    note="what a fixed cut-off fires") for s in "AB"]},
        {"name": "Transfer", "about": "The model moved to the other hospital. Tracked, not gated: this is what onboarding exists for.",
         "metrics": [_metric(f"Alert rate without re-fit · LGBM {a}→{b}", dec["lgbm", a, b]["alerts_no_adapt"], "1f", note="budget 20") for a, b in ("AB", "BA")]
         + [_metric(f"Ranking loss · LGBM {a}→{b}", dec["lgbm", a, b]["rank_loss"], "3f", note=f"95% CI {dec['lgbm', a, b]['rank_loss_lo']:.3f}–{dec['lgbm', a, b]['rank_loss_hi']:.3f}") for a, b in ("AB", "BA")]
         + [_metric(f"Alert band after re-fit on 250 · LGBM {a}→{b}", rec["lgbm", a, b, 250]["alerts@20 p90"] - rec["lgbm", a, b, 250]["alerts@20 p10"], "1f",
                    note="10–90% width over 20 draws") for a, b in ("AB", "BA")]},
    ]
    live = []
    for s in SITES:
        st, (p, _) = S.wards[s].stats(), S.active(s)
        enough = st["bed_days"] >= 50          # a rate over a few bed-days is noise
        live += [_metric(f"Alerts / 100 bed-days · hospital {s} ({p.status})", st["alerts_per_100bd"], "1f",
                         1.25 * p.budget if enough else None, "<=" if enough else None,
                         f"{st['bed_days']:.0f} bed-days since reset" + ("" if enough else ", collecting until 50")),
                 _metric(f"Septic patients flagged in time · hospital {s}", st["caught"] / max(1, st["caught"] + st["missed"]), "pct",
                         note=f"{st['caught']} of {st['caught'] + st['missed']}")]
    suites.append({"name": "Live wards", "about": "The same checks on the wards running right now, since their last reset.", "metrics": live})
    for su in suites:
        gated = [m["pass"] for m in su["metrics"] if m["pass"] is not None]
        su["status"] = "tracked" if not gated else "passing" if all(gated) else "failing"
    return suites


@app.get("/api/models")
def models():
    R = S.store.results
    d = {(r["model"], r["train"], r["test"]): r for r in R["discrimination"]}
    c = {(r["model"], r["train"], r["test"], r["calibration"]): r for r in R["calibration"]}
    deployed = {}
    for s in SITES:
        p, _ = S.active(s)
        deployed.setdefault(p.model, []).append({"site": s, "status": p.status, "version": p.version})
    out = []
    for kind in ("lgbm", "gru"):
        for site in "AB":
            other = "B" if site == "A" else "A"
            key = f"{kind}_{site}"
            m = {"id": key, "kind": "LightGBM" if kind == "lgbm" else "GRU", "trained_at": site, "served": key in MODELS,
                 "home": d[kind, site, site], "away": d[kind, site, other],
                 "ece_raw": c[kind, site, site, "raw"]["ece"], "ece_isotonic": c[kind, site, site, f"isotonic ({site})"]["ece"],
                 "deployed": deployed.get(key, [])}
            if key in MODELS:
                b = S.store.boosters[key]
                gain = b.feature_importance("gain")
                top = np.argsort(-gain)[:12]
                m.update(trees=b.num_trees(), features=len(S.store.features),
                         importance=[{"label": S.store.labels[j], "gain": float(gain[j] / gain.sum())} for j in top])
            else:
                m.update(features="hourly sequence, 106 inputs", note="Offline challenger. Scored in batch; not served, so it has no live explanations.")
            out.append(m)
    return out


@app.get("/api/audit")
def audit(limit: int = 300):
    rows = S.db.q("select * from audit order by id desc limit ?", (limit,))
    for r in rows:
        r["detail"] = json.loads(r["detail"])
    return {"verify": S.db.verify_audit(), "entries": rows}
