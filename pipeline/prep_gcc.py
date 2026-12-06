"""GCC markets: Riyadh (Kaggle "Riyadh Restaurants 20K", Foursquare-derived) and UAE cities beyond Dubai
(OpenStreetMap via fetch_osm.py). Same ICP method as Bangalore, adapted to the fields each source has.

- Riyadh: chain (name frequency), Foursquare price tier, likes, rating /10, category breadth;
  tech-readiness proxy = digital footprint (photos + tips).
- UAE (OSM): chain (brand tag or name frequency), cuisine tags, listing completeness;
  tech-readiness proxy = website / social / delivery / takeaway tags. OSM has no ratings, prices or
  popularity, so UAE scores are a rougher cut, and the app says so.
Also builds ~1.5 km grid cells per city (named after the nearest OSM neighbourhood) for territory planning.
Writes data/interim/gcc.pkl, data/interim/gcc_cells.pkl, data/interim/gcc_stats.json.
"""
from __future__ import annotations

import json
import re
import unicodedata

import numpy as np
import pandas as pd

from common import INTERIM, PROCESSED, haversine_km, percentile_rank, raw_path
from scoring import icp_from_parts, reasons_for, tier_of

CITY_NAME = {"ruh": "Riyadh", "auh": "Abu Dhabi", "shj": "Sharjah", "aan": "Al Ain", "rak": "Ras Al Khaimah", "ajm": "Ajman"}
CELL_KM = 1.5

CAFE = {"Coffee Shop", "Café", "Dessert Shop", "Bakery", "Ice Cream Shop", "Juice Bar", "Donut Shop", "Tea Room",
        "Pastry Shop", "Cupcake Shop", "Creperie", "Chocolate Shop", "Frozen Yogurt Shop", "Bagel Shop", "Pie Shop",
        "Lounge", "Hookah Bar", "Bubble Tea Shop", "Smoothie Shop", "Gelato Shop", "Waffle Shop", "Cafeteria"}
QSR = {"Fast Food Restaurant", "Burger Joint", "Food Truck", "Pizza Place", "Sandwich Place", "Fried Chicken Joint",
       "Falafel Restaurant", "Shawarma Place", "Snack Place", "Food Court", "Kebab Restaurant", "Doner Restaurant",
       "Fish & Chips Shop", "Hot Dog Joint", "Taco Place", "Salad Place", "Wings Joint", "Food Stand", "Breakfast Spot"}
FINE = {"Steakhouse", "French Restaurant", "Sushi Restaurant", "Molecular Gastronomy Restaurant"}
DELIVERY = {"Food Delivery Service"}


def latin_key(name: str) -> str:
    """Chain key: the Latin part before any '(' (e.g. 'Starbucks (ستاربكس)' -> 'starbucks'), else the
    normalised Arabic name."""
    s = str(name)
    head = s.split("(")[0]
    latin = re.sub(r"[^a-z0-9]+", " ", head.lower()).strip()
    if latin:
        return latin
    s = unicodedata.normalize("NFKC", s).replace("ـ", "")
    s = re.sub(r"[ً-ٟ]", "", s)  # Arabic diacritics
    return re.sub(r"\s+", " ", s).strip()


def ruh_segment(cats: str, price: str) -> str:
    cs = [c.strip() for c in str(cats).split(",") if c.strip()]
    if any(c in DELIVERY for c in cs):
        return "Cloud kitchen / delivery"
    if any(c in FINE for c in cs) or price == "Very Expensive":
        return "Fine dining"
    first = cs[0] if cs else ""
    if first in CAFE:
        return "Cafe"
    if first in QSR:
        return "QSR"
    return "Casual dining"


def outlet_pts(o: pd.Series) -> np.ndarray:
    return np.select([o == 1, o == 2, o <= 10, o <= 20], [40, 75, 100, 60], 15)


def score_frame(df: pd.DataFrame, parts: pd.DataFrame, market: str) -> pd.DataFrame:
    df = pd.concat([df.reset_index(drop=True), parts.reset_index(drop=True).add_suffix("_pts")], axis=1)
    parts = parts.reset_index(drop=True)
    df["fit_score"], df["icp_score"] = icp_from_parts(parts, market)
    df["tier"] = df["icp_score"].map(tier_of)
    med = parts.median()
    rs = [reasons_for(parts.loc[i], med, df.loc[i], market) for i in df.index]
    df["reason_1"], df["reason_2"], df["reason_3"] = zip(*rs)
    return df


def riyadh() -> tuple[pd.DataFrame, dict]:
    raw = pd.read_csv(raw_path("riyadh_resturants_clean.csv"))
    n_in = len(raw)
    df = raw.drop_duplicates(["name", "lat", "lng"]).rename(columns={"lng": "lon", "price": "price_tier"}).reset_index(drop=True)
    df["name"] = df["name"].astype(str).str.strip().str.replace(r"\s+", " ", regex=True)
    df["city_key"], df["city"] = "ruh", "Riyadh"
    df["source"] = "Foursquare (Kaggle Riyadh Restaurants 20K)"
    df["name_key"] = df["name"].map(latin_key)
    df["outlets"] = df.groupby("name_key")["name"].transform("count").astype(int)
    df["chain"] = (df["outlets"] >= 3).astype(int)
    df["segment"] = [ruh_segment(c, p) for c, p in zip(df["categories"], df["price_tier"])]
    df["cuisines"] = df["categories"]
    df["cuisine_count"] = df["categories"].fillna("").map(lambda s: len([c for c in s.split(",") if c.strip()]))
    df["likes"] = df["likes"].fillna(0).astype(int)
    parts = pd.DataFrame(index=df.index)
    parts["outlets"] = outlet_pts(df["outlets"])
    parts["cost"] = df["price_tier"].map({"Cheap": 45, "Moderate": 100, "Expensive": 90, "Very Expensive": 75}).fillna(50)
    parts["popularity"] = (percentile_rank(np.log1p(df["likes"])) * 100).round(1)
    r = df["rating"]
    parts["rating"] = np.select([r.isna(), r >= 8.5, r >= 7.5, r >= 6.5], [45, 100, 80, 60], 35)
    cc = df["cuisine_count"]
    parts["breadth"] = np.select([cc <= 1, cc == 2, cc == 3], [40, 65, 85], 100)
    ph, tp = df["photos"].fillna(0), df["tips"].fillna(0)
    parts["digital"] = np.select([(ph >= 50) | (tp >= 10), (ph >= 10) | (tp >= 3), ph >= 1], [100, 70, 40], 15)
    df["tech_ready"] = (parts["digital"] >= 70).astype(int)
    df = score_frame(df, parts, "ruh")
    df["id"] = [f"ruh-{i + 1:05d}" for i in range(len(df))]
    # A web link or a bare coordinate pair is not a name a rep can look for: drop those rows. Done after numbering
    # (and scoring) so every other venue keeps its id and score. All such rows are C-tier, so no plan changes.
    junk = df["name"].str.contains(r"^(?:https?://|www\.)|^-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+$", case=False, regex=True)
    unique = len(df)
    df = df.loc[~junk].reset_index(drop=True)
    return df, dict(rows_in=n_in, rows_unique=unique, dropped_bad_name=int(junk.sum()))


def uae() -> tuple[pd.DataFrame, dict]:
    raw = pd.read_csv(PROCESSED / "uae_osm.csv", dtype=str, keep_default_na=False)
    stats = {"rows_in": len(raw)}
    raw["lat"], raw["lon"] = raw["lat"].astype(float), raw["lon"].astype(float)
    raw["name_best"] = np.where(raw["name_en"] != "", raw["name_en"], raw["name"])
    unnamed = raw["name_best"].str.strip() == ""
    stats["dropped_unnamed"] = int(unnamed.sum())
    df = raw[~unnamed].copy().reset_index(drop=True)
    df["name"] = df["name_best"].str.strip()
    df["city"] = df["city_key"].map(CITY_NAME)
    df["source"] = "OpenStreetMap (Overpass)"
    df["name_key"] = np.where(df["brand"] != "", df["brand"].str.lower(), df["name"].map(latin_key))
    df["outlets"] = df.groupby(["city_key", "name_key"])["name"].transform("count").astype(int)
    df["chain"] = ((df["outlets"] >= 3) | (df["brand_wikidata"] != "")).astype(int)
    seg = df["amenity"].map({"cafe": "Cafe", "fast_food": "QSR", "restaurant": "Casual dining"}).fillna("Casual dining")
    df["segment"] = np.where(df["cuisine"].str.contains("fine_dining"), "Fine dining", seg)
    df["cuisines"] = df["cuisine"].str.replace(";", ", ").str.replace("_", " ")
    df["cuisine_count"] = df["cuisine"].map(lambda s: len([c for c in s.split(";") if c.strip()]))
    df["has_website"] = ((df["website"] != "") | (df["contact_website"] != "")).astype(int)
    df["has_social"] = df["has_social"].replace("", "0").astype(int)
    df["delivery_tag"] = (df["delivery"] == "yes").astype(int)
    df["takeaway_tag"] = (df["takeaway"] == "yes").astype(int)
    parts = pd.DataFrame(index=df.index)
    # A Wikidata-linked brand is a big chain even when OSM maps only one of its outlets here.
    parts["outlets"] = np.where(df["brand_wikidata"] != "", 15, outlet_pts(df["outlets"]))
    cc = df["cuisine_count"]
    parts["breadth"] = np.select([cc == 0, cc == 1, cc == 2], [30, 50, 75], 100)
    filled = ((df["opening_hours"] != "").astype(int) + (df["cuisine"] != "").astype(int)
              + ((df["addr_street"] != "") | (df["addr_suburb"] != "")).astype(int)
              + ((df["name_en"] != "") & (df["name_ar"] != "")).astype(int))
    parts["completeness"] = np.select([filled == 0, filled == 1, filled == 2], [20, 45, 70], 100)
    parts["digital"] = np.select([(df["has_website"] == 1) | (df["has_social"] == 1),
                                  (df["delivery_tag"] == 1) | (df["takeaway_tag"] == 1)], [100, 70], 20)
    df["tech_ready"] = (parts["digital"] >= 70).astype(int)
    df = score_frame(df, parts, "osm")
    ids = []
    for key, grp in df.groupby("city_key", sort=False):
        ids += list(zip(grp.index, [f"{key}-{i + 1:05d}" for i in range(len(grp))]))
    df["id"] = pd.Series(dict(ids))
    stats["rows_named"] = len(df)
    stats["per_city"] = df["city"].value_counts().to_dict()
    return df, stats


def grid_cells(df: pd.DataFrame, places: pd.DataFrame) -> tuple[pd.DataFrame, pd.Series]:
    """~1.5 km grid per city; each account gets a cell id; each cell is named after the nearest OSM place."""
    cells, cell_of = [], pd.Series(index=df.index, dtype=object)
    for key, g in df.groupby("city_key"):
        lat0 = g["lat"].mean()
        ky, kx = 111.32, 111.32 * np.cos(np.radians(lat0))
        iy = np.floor((g["lat"] - g["lat"].min()) * ky / CELL_KM).astype(int)
        ix = np.floor((g["lon"] - g["lon"].min()) * kx / CELL_KM).astype(int)
        cid = key + "-c" + iy.astype(str).str.zfill(3) + ix.astype(str).str.zfill(3)
        cell_of.loc[g.index] = cid
        pl = places[(places["city_key"] == key) & (places["name"].astype(str).str.strip() != "")]
        tmp = g.assign(cell=cid)
        for c, m in tmp.groupby("cell"):
            clat, clon = m["lat"].mean(), m["lon"].mean()
            name = c.split("-c")[1]
            if len(pl):
                d = haversine_km(clat, clon, pl["lat"].values, pl["lon"].values)
                j = int(np.argmin(d))
                if d[j] <= 3.0:
                    name = str(pl.iloc[j]["name"])
            cells.append(dict(id=c, city=CITY_NAME[key], city_key=key, name=name, lat=round(clat, 6), lon=round(clon, 6),
                              n_accounts=len(m), n_a=int((m["tier"] == "A").sum()), n_b=int((m["tier"] == "B").sum()),
                              n_c=int((m["tier"] == "C").sum()),
                              potential=round(float(m.loc[m["tier"].isin(["A", "B"]), "icp_score"].sum()), 1)))
    cells = pd.DataFrame(cells)
    # Disambiguate repeated names within a city ("Al Nahda", "Al Nahda (2)").
    cells["name"] = cells.groupby(["city_key", "name"]).cumcount().map(lambda k: "" if k == 0 else f" ({k + 1})").radd(cells["name"])
    return cells, cell_of


def main():
    r, rstats = riyadh()
    u, ustats = uae()
    places = pd.read_csv(PROCESSED / "osm_places.csv", dtype={"name": str}, keep_default_na=False)
    places["lat"], places["lon"] = places["lat"].astype(float), places["lon"].astype(float)
    df = pd.concat([r, u], ignore_index=True, sort=False)
    cells, cell_of = grid_cells(df, places)
    df["locality"] = cell_of.map(cells.set_index("id")["name"])
    df["cell_id"] = cell_of
    df.to_pickle(INTERIM / "gcc.pkl")
    cells.to_pickle(INTERIM / "gcc_cells.pkl")
    stats = dict(riyadh=rstats, uae=ustats, tiers=df.groupby(["city", "tier"]).size().unstack(fill_value=0).to_dict("index"),
                 cells=cells.groupby("city").size().to_dict())
    (INTERIM / "gcc_stats.json").write_text(json.dumps(stats, indent=1, default=int, ensure_ascii=False))
    print(json.dumps(stats, indent=1, default=int, ensure_ascii=False))


if __name__ == "__main__":
    main()
