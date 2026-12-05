"""Street-level positions for Bangalore BEAT-PLAN accounts only. One-off, cached, max 1 request per second.

Zomato gives each restaurant a locality, not coordinates, so by default every restaurant sits at a fixed
"approximate" spot within ~600 m of its locality centre. For the accounts that actually appear in a beat plan
(data/interim/beat_accounts.csv, written by `npm run plans:build`) we ask Nominatim for something better:

  1. venue: the restaurant itself, if OpenStreetMap has it (name must match, inside the locality's box);
  2. building: the mall / tech park / complex the address says it is inside ("Lido Mall", "Prestige Centre Point");
  3. street: the most specific road named in the Zomato address ("Sampige Road", "100 Feet Road", "15th Cross").

A match is kept only if it is a venue, a building or a road within 2.5 km of the locality centre. Anything else keeps its
approximate spot. Every point is labelled "street-matched" or "approximate" in the app.

Usage policy: real User-Agent (common.USER_AGENT), at most 1 request per second, every answer cached in
data/cache/nominatim_addresses.json so re-runs make no requests. Never called from the live site.
Output: data/cache/address_matches.csv (id, matched, lat, lon, match_type, km_from_locality, query).
"""
from __future__ import annotations

import re
import sys
import unicodedata

import pandas as pd

from common import CACHE, INTERIM, Throttle, haversine_km, http_json, load_json_cache, save_json_cache

NOMINATIM = "https://nominatim.openstreetmap.org/search"
CACHE_FILE = CACHE / "nominatim_addresses.json"
OUT = CACHE / "address_matches.csv"
MAX_KM = 2.5
BOX_DEG = 0.025  # viewbox half-width around the locality centre (~2.7 km)

LANDMARK = re.compile(r"^\s*(opp(osite)?\.?|near|nr\.?|next to|behind|beside|above|below|adjacent( to)?|close to|"
                      r"in front of|facing|landmark|diagonally)\b", re.I)
UNIT = re.compile(r"(\bfloor\b|\bflr\b|\bshop\b|\bunit\b|\bplot\b|\bdoor\b|\bsite\b|\bno\.?\s*\d|#|\bground\b|\bbasement\b|"
                  r"\bterrace\b|\brooftop\b|\bwing\b|\bfood court\b|\bgate\b)", re.I)
BUILDING = re.compile(r"\b(mall|tech park|techpark|complex|arcade|plaza|centre|center|towers?|market|hotel|hospital|"
                      r"metro station|square|chambers|galleria|forum|junction|building|buidling)\b", re.I)
ROAD = re.compile(r"\b(road|rd|main road|main|cross|street|marg|avenue|lane|circle|highway)\b\.?", re.I)
NUMBERED = re.compile(r"^\s*(\d+(st|nd|rd|th)|first|second|third)\b.*\b(main|cross)\b", re.I)
CITY = re.compile(r"\b(bangalore|bengaluru|karnataka|india)\b|\b5600\d\d\b", re.I)
VENUE_CLASSES = {"amenity", "shop", "tourism", "leisure", "building", "craft", "office"}
BUILDING_CLASSES = VENUE_CLASSES | {"landuse", "railway"}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9 ]+", " ", s).strip()


def tokens(s: str) -> set[str]:
    stop = {"the", "and", "restaurant", "cafe", "bar", "kitchen", "by", "of", "co", "new", "s", "road", "rd"}
    return {t for t in norm(s).split() if t not in stop and len(t) > 1}


def clean_parts(address: str, locality: str) -> list[str]:
    out = []
    for p in str(address).split(","):
        p = CITY.sub("", p).strip(" -.")
        if not p or LANDMARK.search(p) or norm(p) == norm(locality) or not re.search(r"[A-Za-z]{2}", p):
            continue
        out.append(re.sub(r"^\s*off\s+", "", p, flags=re.I))
    return out


def building_query(address: str, locality: str) -> str | None:
    """The mall / tech park / complex the restaurant is inside (not one it is opposite or near)."""
    for p in clean_parts(address, locality):
        if BUILDING.search(p) and not UNIT.search(p):
            return f"{p}, {locality}, Bengaluru"
    return None


def street_query(address: str, locality: str) -> str | None:
    """The most specific road in the address: a named road beats a numbered 'Nth Cross / Main'."""
    roads = [p for p in clean_parts(address, locality) if ROAD.search(p) and not UNIT.search(p) and not BUILDING.search(p)]
    if not roads:
        return None
    named = [p for p in roads if not NUMBERED.search(p)]
    return f"{(named or roads)[0]}, {locality}, Bengaluru"


def viewbox(lat: float, lon: float) -> str:
    return f"{lon - BOX_DEG},{lat + BOX_DEG},{lon + BOX_DEG},{lat - BOX_DEG}"


def search(q: str, lat: float, lon: float, cache: dict, throttle: Throttle, dirty: list) -> list:
    key = f"{q}|{lat:.4f},{lon:.4f}"
    if key in cache:
        return cache[key]
    res = http_json(NOMINATIM, params={"q": q, "format": "jsonv2", "limit": 3, "countrycodes": "in",
                                       "viewbox": viewbox(lat, lon), "bounded": 1, "namedetails": 1},
                    throttle=throttle)
    cache[key] = res
    dirty.append(1)
    if len(dirty) % 10 == 0:
        save_json_cache(CACHE_FILE, cache)
    return res


def venue_hit(results: list, name: str, lat: float, lon: float):
    want = tokens(name)
    for r in results:
        cls = r.get("category", r.get("class", ""))
        if cls not in VENUE_CLASSES:
            continue
        got = tokens((r.get("namedetails") or {}).get("name") or r.get("name") or r.get("display_name", "").split(",")[0])
        if not want or not got:
            continue
        overlap = len(want & got) / len(want)
        if overlap < 0.67:
            continue
        km = float(haversine_km(lat, lon, float(r["lat"]), float(r["lon"])))
        if km <= MAX_KM:
            return r, km
    return None, None


def building_hit(results: list, q: str, lat: float, lon: float):
    want = tokens(q.split(",")[0])
    for r in results:
        if r.get("category", r.get("class", "")) not in BUILDING_CLASSES:
            continue
        got = tokens((r.get("namedetails") or {}).get("name") or r.get("name") or r.get("display_name", "").split(",")[0])
        if not want or len(want & got) / len(want) < 0.5:
            continue
        km = float(haversine_km(lat, lon, float(r["lat"]), float(r["lon"])))
        if km <= MAX_KM:
            return r, km
    return None, None


def street_hit(results: list, lat: float, lon: float):
    for r in results:
        if r.get("category", r.get("class", "")) != "highway":
            continue
        km = float(haversine_km(lat, lon, float(r["lat"]), float(r["lon"])))
        if km <= MAX_KM:
            return r, km
    return None, None


def main():
    src = INTERIM / "beat_accounts.csv"
    if not src.exists():
        raise SystemExit("data/interim/beat_accounts.csv is missing: run `npm run plans:build` first.")
    beat = pd.read_csv(src)
    dry = "--dry-run" in sys.argv
    print(f"[geocode_addresses] {len(beat)} beat-plan accounts" + (" (dry run: no requests)" if dry else ""))
    cache = load_json_cache(CACHE_FILE)
    throttle = Throttle(1.1)
    dirty: list = []
    rows = []
    for i, r in enumerate(beat.itertuples(index=False), 1):
        lat, lon = float(r.loc_lat), float(r.loc_lon)
        vq = f"{r.name}, {r.locality}, Bengaluru"
        bq = building_query(r.address, r.locality)
        sq = street_query(r.address, r.locality)
        if dry:
            if i <= 60:
                print(f"  {r.id}: venue «{vq}»  building «{bq}»  street «{sq}»  ← {r.address}")
            continue
        hit, km, kind, used = None, None, "none", ""
        hit, km = venue_hit(search(vq, lat, lon, cache, throttle, dirty), r.name, lat, lon)
        if hit is not None:
            kind, used = "venue", vq
        if hit is None and bq:
            hit, km = building_hit(search(bq, lat, lon, cache, throttle, dirty), bq, lat, lon)
            if hit is not None:
                kind, used = "building", bq
        if hit is None and sq:
            hit, km = street_hit(search(sq, lat, lon, cache, throttle, dirty), lat, lon)
            if hit is not None:
                kind, used = "street", sq
        rows.append(dict(id=r.id, matched=int(hit is not None), lat=round(float(hit["lat"]), 6) if hit is not None else None,
                         lon=round(float(hit["lon"]), 6) if hit is not None else None, match_type=kind,
                         km_from_locality=round(km, 3) if km is not None else None, query=used))
        if i % 25 == 0:
            m = sum(x["matched"] for x in rows)
            print(f"  {i}/{len(beat)} done, {m} matched ({m / len(rows):.0%}), {len(dirty)} new requests", flush=True)
    if dry:
        return
    save_json_cache(CACHE_FILE, cache)
    df = pd.DataFrame(rows)
    df.to_csv(OUT, index=False)
    m = int(df["matched"].sum())
    print(df["match_type"].value_counts().to_string())
    print(f"[geocode_addresses] matched {m}/{len(df)} ({m / max(1, len(df)):.1%}); {len(dirty)} new requests; wrote {OUT}")


if __name__ == "__main__":
    main()
