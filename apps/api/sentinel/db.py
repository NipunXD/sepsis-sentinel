"""SQLite persistence: alerts, outcomes, policy versions and a hash-chained audit log."""
import hashlib
import json
import sqlite3
import threading
import time
from pathlib import Path

SCHEMA = """
create table if not exists alerts (
  id integer primary key, site text, pid integer, bed integer, ward_hour integer, stay_hour integer,
  risk real, drivers text, shadow integer, policy_version integer,
  status text default 'open', reason text, actor text, acted_hour integer);
create table if not exists outcomes (
  site text, pid integer, onset_ward_hour integer, caught integer, lead integer, shadow integer, policy_version integer);
create table if not exists policies (site text, version integer, body text, primary key (site, version));
create table if not exists audit (
  id integer primary key, ts real, actor text, action text, site text, detail text, prev_hash text, hash text);
"""


class DB:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.con = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.con.row_factory = sqlite3.Row
        self.con.executescript(SCHEMA)
        self.lock = threading.Lock()

    def q(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.con.execute(sql, args).fetchall()]

    def x(self, sql, args=()):
        with self.lock:
            return self.con.execute(sql, args).lastrowid

    # ---- audit -------------------------------------------------------------------------------
    def audit(self, actor, action, site=None, **detail):
        with self.lock:
            prev = self.con.execute("select hash from audit order by id desc limit 1").fetchone()
            prev = prev[0] if prev else "genesis"
            ts, body = time.time(), json.dumps(detail, sort_keys=True, default=str)
            h = hashlib.sha256(f"{prev}|{ts:.6f}|{actor}|{action}|{site}|{body}".encode()).hexdigest()
            self.con.execute("insert into audit (ts, actor, action, site, detail, prev_hash, hash) values (?,?,?,?,?,?,?)",
                             (ts, actor, action, site, body, prev, h))

    def verify_audit(self):
        prev, n = "genesis", 0
        for r in self.q("select * from audit order by id"):
            h = hashlib.sha256(f"{prev}|{r['ts']:.6f}|{r['actor']}|{r['action']}|{r['site']}|{r['detail']}".encode()).hexdigest()
            if r["prev_hash"] != prev or r["hash"] != h:
                return {"ok": False, "entries": n, "broken_at": r["id"]}
            prev, n = h, n + 1
        return {"ok": True, "entries": n, "head": prev}


if __name__ == "__main__":
    import tempfile
    d = DB(Path(tempfile.mkdtemp()) / "t.db")
    d.audit("a", "x", "A", k=1)
    d.audit("b", "y", "B", k=2)
    assert d.verify_audit()["ok"]
    d.x("update audit set detail = '{\"k\": 9}' where id = 1")      # tamper
    assert d.verify_audit() == {"ok": False, "entries": 0, "broken_at": 1}
    print("audit chain ok")
