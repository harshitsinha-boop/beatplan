"""Assemble the app tables (data/processed/*.csv) from the interim outputs + geocoding caches.

accounts.csv (Bangalore), market_accounts.csv (Riyadh + UAE), icp_scores.csv (all), localities.csv
(Bangalore localities + GCC grid cells), markets.csv (market sizing), pipeline_stats.csv (counts behind
the de-dup, OSM, model and geocoding reports). Territories and beat plans are built next by
scripts/build-plans.ts (one TypeScript planner shared by the pipeline, the app's what-if tool and the evals).
"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd

from common import CACHE, INTERIM, write_table

CURRENCY = {"Bangalore": "INR", "Riyadh": "SAR", "Abu Dhabi": "AED", "Sharjah": "AED", "Al Ain": "AED",
            "Ras Al Khaimah": "AED", "Ajman": "AED"}
COUNTRY = {"Bangalore": "India", "Riyadh": "Saudi Arabia"}
LICENCE = {
    "Bangalore": "Kaggle 'Zomato Bangalore Restaurants' (himanshupoddar), scraped public Zomato listings (2019); licence as stated on the Kaggle page",
    "Riyadh": "Kaggle 'Riyadh Restaurants 20K' (Foursquare-derived public venue data, 2021); licence as stated on the Kaggle page",
    "osm": "© OpenStreetMap contributors, ODbL 1.0 (pulled via Overpass)",
}


def street_matches() -> pd.DataFrame:
    f = CACHE / "address_matches.csv"
    if not f.exists():
        return pd.DataFrame(columns=["id", "matched", "lat", "lon", "match_type", "km_from_locality"])
    return pd.read_csv(f)


def main():
    india = pd.read_pickle(INTERIM / "india.pkl")
    ilocs = pd.read_pickle(INTERIM / "india_localities.pkl")
    gcc = pd.read_pickle(INTERIM / "gcc.pkl")
    cells = pd.read_pickle(INTERIM / "gcc_cells.pkl")
    istats = json.loads((INTERIM / "india_stats.json").read_text())
    gstats = json.loads((INTERIM / "gcc_stats.json").read_text())

    # ---------------- localities (Bangalore named localities + GCC grid cells) ----------------
    ilocs = ilocs.sort_values("locality").reset_index(drop=True)
    ilocs["id"] = [f"blr-l{i + 1:03d}" for i in range(len(ilocs))]
    loc_id = dict(zip(ilocs["locality"], ilocs["id"]))
    localities = pd.concat([
        pd.DataFrame(dict(id=ilocs["id"], city="Bangalore", name=ilocs["locality"], kind="locality", lat=ilocs["lat"],
                          lon=ilocs["lon"], source=ilocs["source"], display_name=ilocs["display_name"].fillna(""),
                          n_accounts=ilocs["n_accounts"], n_a=ilocs["n_a"], n_b=ilocs["n_b"], n_c=ilocs["n_c"],
                          potential=ilocs["potential"])),
        pd.DataFrame(dict(id=cells["id"], city=cells["city"], name=cells["name"], kind="grid", lat=cells["lat"], lon=cells["lon"],
                          source="grid (1.5 km)", display_name="", n_accounts=cells["n_accounts"], n_a=cells["n_a"],
                          n_b=cells["n_b"], n_c=cells["n_c"], potential=cells["potential"])),
    ], ignore_index=True)

    # ---------------- Bangalore accounts (+ street matches where the address geocoder found one) ----------------
    sm = street_matches()
    sm = sm[sm["matched"] == 1].set_index("id")
    acc = india.copy()
    acc["street_lat"] = acc["id"].map(sm["lat"]) if len(sm) else np.nan
    acc["street_lon"] = acc["id"].map(sm["lon"]) if len(sm) else np.nan
    has_street = acc["street_lat"].notna()
    acc["position_quality"] = np.where(has_street, "street-matched", "approximate")
    acc["lat"] = np.where(has_street, acc["street_lat"], acc["approx_lat"])
    acc["lon"] = np.where(has_street, acc["street_lon"], acc["approx_lon"])
    acc["city"] = "Bangalore"
    acc["locality_id"] = acc["locality"].map(loc_id)
    accounts = acc[["id", "city", "name", "address", "locality", "locality_id", "zone", "lat", "lon", "approx_lat", "approx_lon",
                    "street_lat", "street_lon", "position_quality", "segment", "rest_type", "cuisines", "cuisine_count",
                    "cost_for_two", "cost_band", "rating", "is_new", "votes", "book_table", "online_order", "outlets", "chain",
                    "listings"]].copy()
    accounts["is_new"] = accounts["is_new"].astype(int)
    accounts[["rest_type", "cuisines"]] = accounts[["rest_type", "cuisines"]].fillna("")

    # ---------------- GCC market accounts ----------------
    g = gcc.copy()
    for c in ["name_ar", "brand", "opening_hours", "price_tier"]:
        if c not in g:
            g[c] = ""
        g[c] = g[c].fillna("")
    for c in ["has_website", "has_social", "delivery_tag", "takeaway_tag"]:
        g[c] = g[c].fillna(0).astype(int)
    g["position_quality"] = "source coordinates"
    g["locality_id"] = g["cell_id"]
    market_accounts = g[["id", "city", "city_key", "source", "name", "name_ar", "cuisines", "segment", "lat", "lon",
                         "position_quality", "locality", "locality_id", "outlets", "chain", "brand", "price_tier", "rating",
                         "likes", "photos", "tips", "cuisine_count", "opening_hours", "has_website", "has_social",
                         "delivery_tag", "takeaway_tag", "tech_ready"]].copy()
    market_accounts["cuisines"] = market_accounts["cuisines"].fillna("")
    for c in ["likes", "photos", "tips"]:
        market_accounts[c] = market_accounts[c].astype("Int64")

    # ---------------- ICP scores (all markets, one shape) ----------------
    def scores(df: pd.DataFrame, market_of) -> pd.DataFrame:
        out = pd.DataFrame(dict(account_id=df["id"], market=market_of, city=df["city"] if "city" in df else "Bangalore", fit_score=df["fit_score"],
                                icp_score=df["icp_score"], tier=df["tier"]))
        for comp in ["outlets", "cost", "popularity", "rating", "breadth", "booking", "completeness"]:
            out[f"{comp}_pts"] = df.get(f"{comp}_pts", pd.Series(np.nan, index=df.index))
        tech = df["propensity_pts"] if "propensity_pts" in df else df["digital_pts"]
        out["tech_score"] = tech.values
        out["propensity"] = df["propensity"] if "propensity" in df else np.nan
        for i in (1, 2, 3):
            out[f"reason_{i}"] = df[f"reason_{i}"].fillna("")
        return out

    icp = pd.concat([scores(india, "blr"), scores(gcc, np.where(gcc["city_key"] == "ruh", "ruh", "osm"))], ignore_index=True)

    # ---------------- market sizing ----------------
    def km_cells(lat, lon) -> int:
        lat0 = float(np.mean(lat))
        iy = np.floor(np.asarray(lat) * 111.32).astype(int)
        ix = np.floor(np.asarray(lon) * 111.32 * np.cos(np.radians(lat0))).astype(int)
        return len(set(zip(iy, ix)))

    rows = []
    blr = accounts.merge(icp[["account_id", "tier"]], left_on="id", right_on="account_id")
    for city, df, tech, tech_def, src, lic, cov in [
        ("Bangalore", blr, blr["online_order"], "Share taking online orders (Zomato flag)", "Zomato (Kaggle, 2019)", LICENCE["Bangalore"],
         "Zomato-listed restaurants only (2019 snapshot); positions are approximate unless street-matched."),
    ] + [
        (c, d.merge(icp[["account_id", "tier"]], left_on="id", right_on="account_id"), d["tech_ready"],
         "Digital-footprint proxy (Foursquare photos/tips)" if c == "Riyadh" else "Proxy: website / social / delivery / takeaway tag in OSM",
         "Foursquare (Kaggle, 2021)" if c == "Riyadh" else "OpenStreetMap (Overpass, 2026)",
         LICENCE["Riyadh"] if c == "Riyadh" else LICENCE["osm"],
         "Foursquare venues only (2021 snapshot)." if c == "Riyadh" else
         "OSM coverage varies by city and is incomplete; treat counts as a floor, not a census.")
        for c, d in market_accounts.groupby("city", sort=False)
    ]:
        n = len(df)
        cells_n = km_cells(df["lat"], df["lon"])
        rows.append(dict(city=city, country=COUNTRY.get(city, "UAE"), currency=CURRENCY[city], source=src, licence=lic,
                         total=n, a_tier=int((df["tier"] == "A").sum()), b_tier=int((df["tier"] == "B").sum()),
                         chain_accounts=int(df["chain"].sum()), chain_share=round(float(df["chain"].mean()), 4),
                         occupied_km2=cells_n, density_per_km2=round(n / max(1, cells_n), 2),
                         tech_ready_share=round(float(np.mean(tech)), 4), tech_ready_definition=tech_def,
                         coverage_note=cov))
    markets = pd.DataFrame(rows)

    # ---------------- pipeline stats (report numbers) ----------------
    st = []
    add = lambda key, value, label, detail="", grp="": st.append(dict(key=key, value=float(value), label=label, detail=detail, grp=grp))  # noqa: E731
    add("dedup_rows_in", istats["rows_in"], "Zomato rows in", "Rows repeat once per Zomato listing type", "dedup")
    add("dedup_unique", istats["rows_unique"], "Unique restaurants (name + address)", "", "dedup")
    add("dedup_conflicts", istats["conflicts_online_order"], "Restaurants whose online-order flag disagreed across copies", "Resolved by majority vote (tie = Yes)", "dedup")
    add("dedup_dropped", istats["dropped_no_locality"], "Dropped: no locality", "", "dedup")
    add("accounts_blr", istats["accounts"], "Bangalore restaurants in the app", "", "dedup")
    add("chains_blr", istats["chains"], "Chains (same name at 3+ addresses)", f"{istats['chain_accounts']} outlets", "dedup")
    loc_src = ilocs["source"].value_counts()
    add("localities", len(ilocs), "Bangalore localities geocoded", "Nominatim, one request per unique locality, cached", "geo")
    add("localities_nominatim", loc_src.get("nominatim", 0), "Localities matched by Nominatim", "", "geo")
    add("localities_zone", loc_src.get("zone-centroid", 0), "Localities placed at their Zomato zone centroid", "Vague names like 'North Bangalore'", "geo")
    attempted = int(len(street_matches()))
    matched = int(len(sm))
    add("street_attempted", attempted, "Beat-plan addresses sent to Nominatim", "One-off, 1 request/second, cached", "geo")
    add("street_matched", matched, "Addresses matched to a street", "Within 2.5 km of the locality, street-level or finer", "geo")
    add("street_match_rate", matched / attempted if attempted else 0, "Street match rate", "", "geo")
    add("model_auc_oof", istats["auc_oof"], "Propensity AUC (5-fold grouped CV)", "Every restaurant scored by a model that never saw it or its chain", "model")
    add("model_auc_holdout", istats["auc_holdout"], "Propensity AUC (single 80/20 grouped hold-out)", "", "model")
    add("model_auc_votes_rule", istats["auc_votes_rule"], "Baseline AUC: rank by Zomato votes", "The simple rule a manager might use", "model")
    add("online_share", istats["online_share"], "Share of restaurants taking online orders", "", "model")
    add("riyadh_rows_in", gstats["riyadh"]["rows_in"], "Riyadh rows in", "", "gcc")
    add("riyadh_unique", gstats["riyadh"]["rows_unique"], "Riyadh unique venues (name + coordinates)", "", "gcc")
    add("riyadh_bad_name", gstats["riyadh"].get("dropped_bad_name", 0), "Riyadh venues dropped (name is a web link or coordinates)",
        "A rep cannot look for a link; ids of the other venues are unchanged", "gcc")
    add("osm_rows_in", gstats["uae"]["rows_in"], "UAE OSM venues pulled", "amenity = restaurant / cafe / fast_food", "osm")
    add("osm_unnamed", gstats["uae"]["dropped_unnamed"], "UAE venues dropped (no name)", "A rep cannot find an unnamed venue", "osm")
    rep = pd.read_csv(CACHE / "osm_pull_report.csv")
    for _, r in rep.iterrows():
        named = gstats["uae"]["per_city"].get(r["city"], 0)
        add(f"osm_{r['city'].lower().replace(' ', '_')}", r["venues"], f"OSM venues: {r['city']}",
            f"{named} named · scope: {r['scope']} · pulled {r['pulled_on']}", "osm")
    pipeline_stats = pd.DataFrame(st)

    write_table(localities, "localities")
    write_table(accounts, "accounts")
    write_table(market_accounts, "market_accounts")
    write_table(icp, "icp_scores", float_digits=5)
    write_table(markets, "markets")
    write_table(pipeline_stats, "pipeline_stats")
    print(markets[["city", "total", "a_tier", "b_tier", "chain_share", "density_per_km2", "tech_ready_share"]].to_string(index=False))


if __name__ == "__main__":
    main()
