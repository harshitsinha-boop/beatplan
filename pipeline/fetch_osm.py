"""One-off Overpass pull of OpenStreetMap restaurants for UAE cities beyond Dubai (+ neighbourhood names).

Queries amenity=restaurant|cafe|fast_food inside each emirate's boundary, clipped to the city's bounding box,
plus place=suburb|quarter|neighbourhood nodes (used only to name map territories). Riyadh gets the place
names only (its restaurants come from the Kaggle Foursquare file).

Etiquette: 7 sequential queries with pauses (well under 10,000/day), a real User-Agent, results cached to
data/processed/uae_osm.csv and data/processed/osm_places.csv. Re-runs read the cache; pass --refresh to re-pull.
Phone tags are dropped at extraction and never stored. Data (c) OpenStreetMap contributors, ODbL 1.0.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import date

import pandas as pd

from common import CACHE, INTERIM, PROCESSED, http_json

OVERPASS = "https://overpass-api.de/api/interpreter"

# (key, city name, ISO 3166-2 area of the emirate, bbox south, west, north, east)
CITIES = [
    ("auh", "Abu Dhabi", "AE-AZ", 24.15, 54.20, 24.65, 54.85),
    ("shj", "Sharjah", "AE-SH", 25.20, 55.33, 25.45, 55.70),
    ("aan", "Al Ain", "AE-AZ", 24.00, 55.55, 24.40, 55.95),
    ("rak", "Ras Al Khaimah", "AE-RK", 25.55, 55.70, 25.95, 56.10),
    ("ajm", "Ajman", "AE-AJ", 25.35, 55.40, 25.48, 55.60),
]
RIYADH_BBOX = (24.45, 46.25, 24.95, 46.95)

KEEP_TAGS = ["name", "name:en", "name:ar", "amenity", "cuisine", "brand", "brand:wikidata", "opening_hours",
             "website", "contact:website", "delivery", "takeaway", "drive_through", "outdoor_seating",
             "addr:street", "addr:suburb", "addr:city"]
SOCIAL = ["contact:instagram", "contact:facebook", "contact:twitter", "contact:tiktok"]


def run(query: str, label: str) -> dict:
    print(f"  overpass: {label} …", flush=True)
    t0 = time.time()
    res = http_json(OVERPASS, data={"data": query}, timeout=200)
    print(f"    {len(res.get('elements', []))} elements in {time.time() - t0:.0f}s")
    time.sleep(8)  # be gentle with the shared public instance
    return res


PLACE_RE = "^(suburb|quarter|neighbourhood|village|town|locality|hamlet)$"


def city_query(iso: str, s: float, w: float, n: float, e: float, with_area: bool) -> str:
    bb = f"({s},{w},{n},{e})"
    area = f'area["ISO3166-2"="{iso}"]->.a;' if with_area else ""
    scope = "(area.a)" if with_area else ""
    return f'[out:json][timeout:180];{area}nwr["amenity"~"^(restaurant|cafe|fast_food)$"]{scope}{bb};out center tags;'


def places_query(s: float, w: float, n: float, e: float) -> str:
    # `out center tags` keeps node coordinates (plain `out tags` drops them).
    return f'[out:json][timeout:120];node["place"~"{PLACE_RE}"]({s},{w},{n},{e});out center tags;'


def element_rows(res: dict, key: str, city: str):
    venues, places = [], []
    for el in res.get("elements", []):
        tags = el.get("tags", {})
        lat = el.get("lat", el.get("center", {}).get("lat"))
        lon = el.get("lon", el.get("center", {}).get("lon"))
        if lat is None or lon is None:
            continue
        if "place" in tags and "amenity" not in tags:
            places.append(dict(city_key=key, city=city, name=tags.get("name:en") or tags.get("name", ""),
                               name_ar=tags.get("name:ar", ""), place=tags["place"], lat=round(lat, 6), lon=round(lon, 6)))
            continue
        row = dict(city_key=key, city=city, osm_type=el["type"], osm_id=el["id"], lat=round(lat, 6), lon=round(lon, 6))
        for t in KEEP_TAGS:
            row[t.replace(":", "_")] = tags.get(t, "")
        row["has_social"] = int(any(tags.get(t) for t in SOCIAL))
        venues.append(row)
    return venues, places


def main():
    refresh = "--refresh" in sys.argv
    out_v, out_p = PROCESSED / "uae_osm.csv", PROCESSED / "osm_places.csv"
    report_file = CACHE / "osm_pull_report.csv"
    report = pd.read_csv(report_file).to_dict("records") if report_file.exists() and not refresh else []
    if out_v.exists() and not refresh:
        print(f"[fetch_osm] venue cache present ({out_v.name}); pass --refresh to re-pull")
    else:
        venues, report = [], []
        for key, city, iso, s, w, n, e in CITIES:
            res = run(city_query(iso, s, w, n, e, True), city)
            v, _ = element_rows(res, key, city)
            how = "emirate boundary ∩ city bbox"
            if not v:  # boundary lookup failed: fall back to the bounding box alone
                res = run(city_query(iso, s, w, n, e, False), f"{city} (bbox fallback)")
                v, _ = element_rows(res, key, city)
                how = "city bbox only"
            (INTERIM / f"overpass_{key}.json").write_text(json.dumps(res))
            venues += v
            report.append(dict(city=city, venues=len(v), scope=how, pulled_on=date.today().isoformat()))
        pd.DataFrame(venues).drop_duplicates(["osm_type", "osm_id"]).to_csv(out_v, index=False)
    have = set(pd.read_csv(out_p)["city_key"]) if out_p.exists() else set()
    want = {c[0] for c in CITIES} | {"ruh"}
    if want <= have and not refresh:
        print(f"[fetch_osm] place-name cache present ({out_p.name})")
    else:
        places = []
        for key, city, _iso, s, w, n, e in CITIES + [("ruh", "Riyadh", "", *RIYADH_BBOX)]:
            _, p = element_rows(run(places_query(s, w, n, e), f"{city} place names"), key, city)
            places += p
        pd.DataFrame(places).drop_duplicates(["city_key", "name", "lat", "lon"]).to_csv(out_p, index=False)
    pl = pd.read_csv(out_p)
    rep = pd.DataFrame([r for r in report if not str(r["city"]).startswith("Riyadh")])
    rep = rep[[c for c in ("city", "venues", "scope", "pulled_on") if c in rep.columns]]
    rep["place_names"] = rep["city"].map(pl.groupby("city").size()).fillna(0).astype(int)
    rep.to_csv(report_file, index=False)  # committed: feeds the eval report
    print(rep.to_string(index=False))
    print(f"  places per city: {pl.groupby('city').size().to_dict()}")


if __name__ == "__main__":
    main()
