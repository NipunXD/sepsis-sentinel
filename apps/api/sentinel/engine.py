"""Ward engine: replays a hospital's test patients through its beds, one hour per tick.

Each tick scores every occupied bed with the site's active policy, raises an alert on a rising edge
over the alarm threshold (with that hour's top SHAP drivers), expires alerts nobody answered, and
records whether each septic patient was flagged in the 12 h before onset.
"""
import asyncio
import json
import time

import numpy as np

BEDS = 16
EXPIRE_AFTER_H = 6
SPEEDS = (0.1, 0.5, 2.0, 8.0)     # ward hours per real second; 0.1 leaves about a minute to answer an alert


class Ward:
    def __init__(self, store, db, site, active):
        self.store, self.db, self.site, self.active = store, db, site, active
        rng = np.random.default_rng(7 if site == "A" else 11)
        pids = [int(p) for p in store.pids(site, "test")]
        rng.shuffle(pids)
        free, self.stays = [None] * BEDS, []
        for pid in pids:
            n = store.rows[pid][1] - store.rows[pid][0]
            if None in free:                                    # first occupants are already mid-stay
                b, start = free.index(None), -int(rng.integers(0, min(n - 1, 30) + 1))
            else:
                b = int(np.argmin(free))
                start = free[b]
            self.stays.append((pid, b, start, n))
            free[b] = start + n + 2                              # 2 h turnover between patients
        self.end = min(free) - 1
        self.by_pid = {s[0]: s for s in self.stays}
        self.t = self.t0 = 36
        self.playing, self.speed, self.last = True, SPEEDS[0], time.monotonic()
        self.subscribers: set[asyncio.Queue] = set()

    # ---- lookup ---------------------------------------------------------------------------------
    def stay_at(self, bed, t=None):
        t = self.t if t is None else t
        for s in self.stays:
            if s[1] == bed and s[2] <= t < s[2] + s[3]:
                return s
        return None

    def hour_of(self, pid):
        """Hours into the stay at the current ward time, or None if the patient has not arrived."""
        s = self.by_pid.get(pid)
        if s is None or self.t < s[2]:
            return None
        return min(s[3] - 1, self.t - s[2])

    # ---- clock ----------------------------------------------------------------------------------
    def tick(self):
        self.t += 1
        t = self.t
        pol, cal = self.active(self.site)
        shadow = int(pol.status == "shadow")
        raised = []
        for b in range(BEDS):
            s = self.stay_at(b, t)
            if not s:
                continue
            pid, _, start, n = s
            h = t - start
            score = self.store.score(pol.model, pid)
            if score[h] >= pol.threshold and (h == 0 or score[h - 1] < pol.threshold):
                ex = self.store.explain(pol.model, pid, h, k=3)
                aid = self.db.x("insert into alerts (site, pid, bed, ward_hour, stay_hour, risk, drivers, shadow, policy_version) "
                                "values (?,?,?,?,?,?,?,?,?)",
                                (self.site, pid, b + 1, t, h, float(cal([score[h]])[0]),
                                 json.dumps(ex["up"]), shadow, pol.version))
                raised.append(aid)
            onset = self.store.onset[pid]
            if onset is not None and h == min(onset + 3, n - 1) and start + onset >= self.t0:
                hits = [i for i in range(max(0, onset - 12), h + 1) if score[i] >= pol.threshold]
                self.db.x("insert into outcomes values (?,?,?,?,?,?,?)",
                          (self.site, pid, start + onset, int(bool(hits)), onset - hits[0] if hits else None, shadow, pol.version))
        self.db.x("update alerts set status='expired', acted_hour=? where site=? and status='open' and ward_hour<=?",
                  (t, self.site, t - EXPIRE_AFTER_H))
        self.publish({"type": "tick", "t": t, "alerts": raised})

    def reset(self):
        self.db.x("delete from alerts where site=?", (self.site,))
        self.db.x("delete from outcomes where site=?", (self.site,))
        self.t = self.t0 = 0
        self.publish({"type": "reset", "t": 0, "alerts": []})

    def publish(self, msg):
        for q in list(self.subscribers):
            q.put_nowait(msg)

    # ---- views ----------------------------------------------------------------------------------
    def bed_hours(self):
        return sum(max(0, min(start + n - 1, self.t) - max(start, self.t0) + 1) for _, _, start, n in self.stays)

    def stats(self):
        bd = self.bed_hours() / 24
        rows = self.db.q("select shadow, status, count(*) n from alerts where site=? group by shadow, status", (self.site,))
        alerts = {"live": 0, "shadow": 0}
        status = {}
        for r in rows:
            alerts["shadow" if r["shadow"] else "live"] += r["n"]
            if not r["shadow"]:
                status[r["status"]] = status.get(r["status"], 0) + r["n"]
        out = self.db.q("select caught, lead, shadow from outcomes where site=?", (self.site,))
        leads = sorted(o["lead"] for o in out if o["caught"])
        total = alerts["live"] + alerts["shadow"]
        answered = sum(v for k, v in status.items() if k in ("acknowledged", "escalated", "dismissed"))
        return {"bed_days": bd, "alerts": alerts, "alerts_per_100bd": 100 * total / bd if bd else 0,
                "status": status, "answered_share": answered / alerts["live"] if alerts["live"] else None,
                "caught": sum(o["caught"] for o in out), "missed": sum(1 - o["caught"] for o in out),
                "median_lead_h": leads[(len(leads) - 1) // 2] if leads else None}

    def snapshot(self):
        pol, cal = self.active(self.site)
        beds = []
        for b in range(BEDS):
            s = self.stay_at(b)
            if not s:
                nxt = min((x[2] for x in self.stays if x[1] == b and x[2] > self.t), default=None)
                beds.append({"bed": b + 1, "empty": True, "next_in_h": None if nxt is None else nxt - self.t})
                continue
            pid, _, start, n = s
            h = self.t - start
            score = self.store.score(pol.model, pid)
            risk = cal(score[max(0, h - 23): h + 1])
            v = self.store.vitals(pid, h)
            state = "alarm" if score[h] >= pol.threshold else "watch" if score[h] >= pol.watch_threshold else "stable"
            alert = self.db.q("select id, status, ward_hour from alerts where site=? and pid=? order by id desc limit 1", (self.site, pid))
            onset = self.store.onset[pid]
            outcome = None
            if onset is not None and h >= onset:
                hits = [i for i in range(max(0, onset - 12), min(h, onset + 3) + 1) if score[i] >= pol.threshold]
                outcome = {"onset_hour": onset, "caught": bool(hits), "lead_h": onset - hits[0] if hits else None,
                           "final": h >= min(onset + 3, n - 1)}
            beds.append({
                "bed": b + 1, "empty": False, "pid": pid, **{k: self.store.demographics(pid)[k] for k in ("age", "sex")},
                "hour": h, "los": n, "state": state, "risk": float(risk[-1]), "trend": [round(float(x), 4) for x in risk],
                "vitals": {k: v[k][-1] for k in ("hr", "map", "spo2", "rr", "temp")}, "mews": v["mews"][-1],
                "alert": alert[0] if alert else None, "outcome": outcome,
            })
        return {"site": self.site, "t": self.t, "t0": self.t0, "end": self.end, "playing": self.playing, "speed": self.speed,
                "beds": beds, "stats": self.stats()}
