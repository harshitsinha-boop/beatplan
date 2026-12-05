"""Geocode the UNIQUE Bangalore localities (~93) with Nominatim. One-off, cached, max 1 request/second.

Zomato rows carry a locality name, not coordinates. We geocode each distinct locality once and cache the
raw answers in data/cache/nominatim_localities.json, so re-runs make zero requests.
Output: data/interim/locality_coords.csv (locality, lat, lon, source, display_name, osm_class, osm_type).
"""
from __future__ import annotations

import pandas as pd

from common import CACHE, INTERIM, Throttle, http_json, load_json_cache, raw_path, save_json_cache

NOMINATIM = "https://nominatim.openstreetmap.org/search"
CACHE_FILE = CACHE / "nominatim_localities.json"
# Greater Bangalore bounding box: anything outside is rejected as a bad match.
BBOX = dict(lat_min=12.75, lat_max=13.30, lon_min=77.35, lon_max=77.90)
VIEWBOX = f"{BBOX['lon_min']},{BBOX['lat_max']},{BBOX['lon_max']},{BBOX['lat_min']}"


def inside(lat: float, lon: float) -> bool:
    return BBOX["lat_min"] <= lat <= BBOX["lat_max"] and BBOX["lon_min"] <= lon <= BBOX["lon_max"]


def search(q: str, cache: dict, throttle: Throttle) -> list:
    if q in cache:
        return cache[q]
    res = http_json(NOMINATIM, params={"q": q, "format": "jsonv2", "limit": 3, "countrycodes": "in",
                                       "viewbox": VIEWBOX, "bounded": 1, "addressdetails": 0}, throttle=throttle)
    cache[q] = res
    save_json_cache(CACHE_FILE, cache)  # save as we go: an interrupted run loses nothing
    return res


# Spelling variants OSM uses for a few Zomato locality names (query text only; no coordinates are hand-entered).
ALIASES = {"Rammurthy Nagar": "Ramamurthy Nagar", "Sadashiv Nagar": "Sadashivanagar", "Vijay Nagar": "Vijayanagar"}
# Zone-like names that Nominatim matches to random businesses ("... Bangalore" offices): use the zone fallback.
VAGUE = {"North Bangalore", "South Bangalore", "East Bangalore", "West Bangalore", "Central Bangalore"}
AREA_CLASSES = {"place", "boundary", "landuse", "highway", "railway", "leisure"}


def best(results: list, name: str) -> dict | None:
    """First in-bbox result that is an area/road/station, or a POI whose ADDRESS (not its own name) contains
    the locality. Rejects matches like 'Vijay Paints' for 'Vijay Nagar'."""
    parts = [p.strip().lower() for p in name.split(",") if p.strip()]
    for r in results:
        lat, lon = float(r["lat"]), float(r["lon"])
        if not inside(lat, lon):
            continue
        cls = r.get("category", r.get("class", ""))
        if cls in AREA_CLASSES:
            return r
        addr = r.get("display_name", "").lower().split(",", 1)[-1]
        if any(p in addr for p in parts):
            return r
    return None


def main():
    zones = pd.read_csv(raw_path("zomato.csv"), usecols=["location", "listed_in(city)"])
    names = sorted(zones["location"].dropna().unique())
    print(f"[geocode_localities] {len(names)} unique localities")
    cache = load_json_cache(CACHE_FILE)
    throttle = Throttle(1.1)
    rows = []
    for name in names:
        hit, used = None, None
        qname = ALIASES.get(name, name)
        for q in ([] if name in VAGUE else (f"{qname}, Bengaluru, Karnataka, India", f"{qname}, Bangalore")):
            hit = best(search(q, cache, throttle), qname)
            if hit:
                used = q
                break
        if hit:
            rows.append(dict(locality=name, lat=round(float(hit["lat"]), 6), lon=round(float(hit["lon"]), 6),
                             source="nominatim", query=used, display_name=hit.get("display_name", "")[:200],
                             osm_class=hit.get("category", hit.get("class", "")), osm_type=hit.get("type", "")))
        else:
            rows.append(dict(locality=name, lat=None, lon=None, source="unmatched", query="", display_name="",
                             osm_class="", osm_type=""))
    df = pd.DataFrame(rows)

    # Fallback for the few vague names Nominatim cannot place (e.g. "North Bangalore"): the
    # restaurant-weighted centroid of the Zomato zones ("listed_in(city)") their restaurants are listed under.
    missing = df["lat"].isna()
    if missing.any():
        zone_names = sorted(zones["listed_in(city)"].dropna().unique())
        zrows = []
        for z in zone_names:
            hit = best(search(f"{z}, Bengaluru, Karnataka, India", cache, throttle), z)
            if hit:
                zrows.append(dict(zone=z, zlat=float(hit["lat"]), zlon=float(hit["lon"])))
        zc = pd.DataFrame(zrows)
        for i in df.index[missing]:
            loc = df.at[i, "locality"]
            mem = zones[zones["location"] == loc].merge(zc, left_on="listed_in(city)", right_on="zone")
            if len(mem):
                df.at[i, "lat"] = round(mem["zlat"].mean(), 6)
                df.at[i, "lon"] = round(mem["zlon"].mean(), 6)
                df.at[i, "source"] = "zone-centroid"
    out = INTERIM / "locality_coords.csv"
    df.to_csv(out, index=False)
    print(df["source"].value_counts().to_string())
    print(f"  wrote {out}")


if __name__ == "__main__":
    main()
