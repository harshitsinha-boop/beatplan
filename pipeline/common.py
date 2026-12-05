"""Shared helpers for the BeatPlan offline pipeline.

Raw downloads in data/raw/ are only ever READ (never written). Network pulls (Nominatim, Overpass)
are one-off, rate-limited, sent with a real User-Agent and cached, so re-running the pipeline makes
no new requests unless the cache is deleted. Nothing here is ever called from the live site.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
INTERIM = ROOT / "data" / "interim"      # gitignored scratch (raw API dumps, pickles)
CACHE = ROOT / "data" / "cache"          # committed: small JSON caches of one-off geocoding calls
PROCESSED = ROOT / "data" / "processed"  # committed: CSVs that `npm run db:load` loads into Postgres
for d in (INTERIM, CACHE, PROCESSED):
    d.mkdir(parents=True, exist_ok=True)

# A real, identifying User-Agent (Nominatim + Overpass usage policies). No personal data in it.
USER_AGENT = os.environ.get(
    "OSM_USER_AGENT",
    "BeatPlan-pipeline/0.1 (open-source portfolio demo; one-off cached pulls; max 1 request/second)",
)

SEGMENTS = ["QSR", "Casual dining", "Cafe", "Cloud kitchen / delivery", "Fine dining", "Bar / pub"]


def raw_path(name: str) -> Path:
    """Read-only access to a raw file. Fails loudly if it is missing (raw data is never committed)."""
    p = RAW / name
    if not p.exists():
        raise SystemExit(f"Missing raw file {p}. Copy the dataset into data/raw/ (see DATASETS / README).")
    return p


def haversine_km(lat1, lon1, lat2, lon2):
    """Great-circle distance in km. Works on scalars or numpy arrays."""
    lat1, lon1, lat2, lon2 = map(np.radians, (lat1, lon1, lat2, lon2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 6371.0088 * 2 * np.arcsin(np.sqrt(a))


def stable_unit(key: str, salt: str = "") -> float:
    """Deterministic pseudo-random number in [0, 1) from a string (no global RNG state)."""
    h = hashlib.sha256(f"{salt}|{key}".encode()).hexdigest()
    return int(h[:12], 16) / float(16 ** 12)


def approximate_spot(key: str, lat: float, lon: float, radius_m: float = 600.0) -> tuple[float, float]:
    """A fixed spot within `radius_m` of (lat, lon), uniform over the disc, derived from `key`.
    Used ONLY when a restaurant has no coordinates of its own; always labelled 'approximate'."""
    ang = 2 * math.pi * stable_unit(key, "angle")
    r = radius_m * math.sqrt(stable_unit(key, "radius"))
    dlat = (r * math.cos(ang)) / 111_320.0
    dlon = (r * math.sin(ang)) / (111_320.0 * math.cos(math.radians(lat)))
    return round(lat + dlat, 6), round(lon + dlon, 6)


class Throttle:
    """Enforces a minimum gap between requests (Nominatim: max 1 request per second)."""

    def __init__(self, min_gap_s: float):
        self.min_gap_s = min_gap_s
        self.last = 0.0

    def wait(self):
        gap = time.monotonic() - self.last
        if gap < self.min_gap_s:
            time.sleep(self.min_gap_s - gap)
        self.last = time.monotonic()


def http_json(url: str, params: dict | None = None, data: dict | None = None, timeout: int = 60,
              throttle: Throttle | None = None, tries: int = 4):
    """GET (or POST form `data`) returning parsed JSON, with the User-Agent, throttling and backoff."""
    if params:
        url = f"{url}?{urllib.parse.urlencode(params)}"
    body = urllib.parse.urlencode(data).encode() if data else None
    last_err = None
    for attempt in range(tries):
        if throttle:
            throttle.wait()
        req = urllib.request.Request(url, data=body, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:  # 429 / 5xx: back off and retry
            last_err = e
            if e.code in (429, 502, 503, 504):
                time.sleep(5 * (attempt + 1) ** 2)
                continue
            raise
        except (urllib.error.URLError, TimeoutError) as e:
            last_err = e
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"Request failed after {tries} tries: {last_err}")


def load_json_cache(path: Path) -> dict:
    return json.loads(path.read_text()) if path.exists() else {}


def save_json_cache(path: Path, obj: dict):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1, sort_keys=True))
    tmp.replace(path)


def write_table(df: pd.DataFrame, name: str, float_digits: int = 6):
    """Write data/processed/<name>.csv (columns must match the migration for that table)."""
    out = PROCESSED / f"{name}.csv"
    df.to_csv(out, index=False, float_format=f"%.{float_digits}g" if float_digits else None)
    print(f"  wrote {out.relative_to(ROOT)} ({len(df):,} rows)")
    return out


def percentile_rank(s: pd.Series) -> pd.Series:
    """0..1 rank, ties averaged; NaN stays NaN."""
    return s.rank(pct=True, method="average")
