"""Fetch PhysioNet/CinC 2019 training sets A and B (40,336 .psv files) into data/raw/.

There is no zip, so files come one by one from PhysioNet's AWS open-data mirror
(s3://physionet-open), which tolerates far more parallelism than physionet.org.
Re-runnable: files already on disk are skipped.
"""
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BUCKET = "https://physionet-open.s3.amazonaws.com"
PREFIX = "challenge-2019/1.0.0/training/"
OUT = Path(__file__).resolve().parents[1] / "data" / "raw"


def list_keys():
    keys, token = [], None
    while True:
        url = f"{BUCKET}/?list-type=2&prefix={PREFIX}"
        if token:
            url += "&continuation-token=" + urllib.parse.quote(token)
        xml = urllib.request.urlopen(url).read().decode()
        keys += [k for k in re.findall(r"<Key>([^<]+\.psv)</Key>", xml)]
        m = re.search(r"<NextContinuationToken>([^<]+)</NextContinuationToken>", xml)
        if not m:
            return keys
        token = m.group(1)


def fetch(key):
    dest = OUT / key[len(PREFIX):]
    if dest.exists() and dest.stat().st_size:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(3):
        try:
            data = urllib.request.urlopen(f"{BUCKET}/{key}", timeout=30).read()
            break
        except OSError:
            if attempt == 2:
                raise
    dest.write_bytes(data)


if __name__ == "__main__":
    keys = [k for k in list_keys() if "/training_set" in k]
    print(len(keys), "files")
    with ThreadPoolExecutor(64) as ex:
        list(ex.map(fetch, keys))
    for s in "AB":
        print(s, len(list((OUT / f"training_set{s}").glob("*.psv"))))
