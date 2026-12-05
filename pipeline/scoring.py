"""The transparent ICP score, shared by every market.

ICP score (0-100) = 75% "fit" (a weighted average of 0-100 component points) + 25% "tech-readiness".
Fit components use only fields the source actually has; missing components are dropped and the
remaining weights re-normalised (so OSM-only markets lean on fewer signals, and say so).
Tiers use the SAME absolute thresholds in every market: A >= 68, B >= 52, else C. They were set once, as a
product rule (roughly "A-tier = the top fifth of Bangalore"), before any eval was run, and are never tuned to
make an eval pass.
"""
from __future__ import annotations

import math

import pandas as pd

TIER_A = 68.0
TIER_B = 52.0
TECH_WEIGHT = 0.25

# Weights of the fit components (relative; re-normalised over the components a market has).
FIT_WEIGHTS = {"outlets": 0.25, "cost": 0.15, "popularity": 0.25, "rating": 0.10, "breadth": 0.10, "booking": 0.15,
               "completeness": 0.10}
MARKET_FIT = {
    "blr": ["outlets", "cost", "popularity", "rating", "breadth", "booking"],
    "ruh": ["outlets", "cost", "popularity", "rating", "breadth"],
    "osm": ["outlets", "breadth", "completeness"],
}
TECH_PART = {"blr": "propensity", "ruh": "digital", "osm": "digital"}
LABEL = {"outlets": "Outlets", "cost": "Price / ticket size", "popularity": "Popularity", "rating": "Rating",
         "breadth": "Menu breadth", "booking": "Table booking", "completeness": "Listing completeness",
         "propensity": "Tech-readiness (model)", "digital": "Digital footprint"}


def weights_for(market: str) -> dict[str, float]:
    comps = MARKET_FIT[market]
    tot = sum(FIT_WEIGHTS[c] for c in comps)
    w = {c: (1 - TECH_WEIGHT) * FIT_WEIGHTS[c] / tot for c in comps}
    w[TECH_PART[market]] = TECH_WEIGHT
    return w


def icp_from_parts(parts: pd.DataFrame, market: str):
    """Returns (fit_score, icp_score) series, both 0-100, rounded to 1 dp."""
    comps = MARKET_FIT[market]
    tot = sum(FIT_WEIGHTS[c] for c in comps)
    fit = sum(parts[c] * FIT_WEIGHTS[c] for c in comps) / tot
    icp = (1 - TECH_WEIGHT) * fit + TECH_WEIGHT * parts[TECH_PART[market]]
    return fit.round(1), icp.round(1)


def tier_of(score: float) -> str:
    return "A" if score >= TIER_A else "B" if score >= TIER_B else "C"


def _fmt_int(n) -> str:
    return f"{int(n):,}"


def phrase(comp: str, positive: bool, row: pd.Series, market: str) -> str:
    """One plain-English sentence for a component, worded for the direction it pushes the score."""
    city = {"blr": "Bangalore", "ruh": "Riyadh"}.get(market, str(row.get("city", "this city")))
    if comp == "outlets":
        o = int(row["outlets"])
        if str(row.get("brand_wikidata") or "").strip():
            return f"Part of a big brand ({row.get('brand') or row.get('name')}): probably on an enterprise POS already"
        if o == 1:
            return "Single outlet: smaller deal, but the owner decides fast"
        if o > 20:
            return f"Large chain ({o} outlets in {city}): probably on an enterprise POS already"
        return f"{o} outlets in {city}: one POS with shared inventory across outlets is a strong hook"
    if comp == "cost":
        if market == "blr":
            c = row.get("cost_for_two")
            if pd.isna(c):
                return "No price listed on Zomato"
            return (f"₹{_fmt_int(c)} for two: a ticket size that can pay for software" if positive
                    else f"Low ticket (₹{_fmt_int(c)} for two): price-sensitive")
        p = row.get("price_tier") or "unknown"
        return (f"{p} price tier on Foursquare: can afford a paid tool" if positive
                else f"{p} price tier on Foursquare: price-sensitive" if p != "unknown" else "No price tier on Foursquare")
    if comp == "popularity":
        pct = float(row.get("popularity_pts", 50))
        if market == "blr":
            v = int(row["votes"])
            return (f"Busy: {_fmt_int(v)} Zomato votes (top {max(1, round(100 - pct))}% in {city})" if positive
                    else f"Few reviews ({_fmt_int(v)} Zomato votes): low footfall or new")
        lk = int(row.get("likes") or 0)
        return (f"Popular: {_fmt_int(lk)} Foursquare likes (top {max(1, round(100 - pct))}% in {city})" if positive
                else f"Little Foursquare activity ({_fmt_int(lk)} likes)")
    if comp == "rating":
        r = row.get("rating")
        if market == "blr":
            if pd.isna(r):
                return "Newly listed on Zomato: still setting up" if row.get("is_new") else "Not rated on Zomato yet"
            return (f"Rated {r:.1f}/5: an established, healthy business" if positive
                    else f"Rated {r:.1f}/5: may be struggling")
        if pd.isna(r):
            return "Not rated on Foursquare yet"
        return f"Rated {r:.1f}/10 on Foursquare" + (": well liked" if positive else ": mixed reviews")
    if comp == "breadth":
        n = int(row.get("cuisine_count") or 0)
        if positive:
            return f"{n} cuisines on the menu: inventory and recipe costing get complex"
        return "Narrow, single-cuisine menu: simpler inventory" if n <= 1 else f"Only {n} cuisines listed: simpler inventory"
    if comp == "booking":
        return ("Takes table bookings: table management and KOTs are daily pain points" if positive
                else "No table booking: mostly walk-in or takeaway")
    if comp == "completeness":
        return ("Detailed OSM listing (hours, cuisine, address): an organised operator" if positive
                else "Sparse OSM listing: little public detail")
    if comp == "propensity":
        p = float(row["propensity"])
        return (f"Profile matches restaurants that already take online orders ({p:.0%} tech-readiness)" if positive
                else f"Profile looks offline-first ({p:.0%} tech-readiness): lead with simple billing")
    if comp == "digital":
        if market == "ruh":
            ph, tp = int(row.get("photos") or 0), int(row.get("tips") or 0)
            return (f"Active online: {_fmt_int(ph)} photos and {_fmt_int(tp)} tips on Foursquare" if positive
                    else "Small online footprint on Foursquare")
        sig = [s for s, k in (("website", "has_website"), ("social links", "has_social"), ("delivery", "delivery_tag"),
                              ("takeaway", "takeaway_tag")) if int(row.get(k) or 0)]
        return (f"Already digital: {', '.join(sig)} in its OSM listing" if positive and sig
                else "No website, social or delivery tags in OSM")
    return comp


def reasons_for(parts_row: pd.Series, medians: pd.Series, row: pd.Series, market: str) -> tuple[str, str, str]:
    """Top-3 drivers: the components whose weighted points differ most from a typical (median) restaurant."""
    w = weights_for(market)
    deltas = {c: w[c] * (float(parts_row[c]) - float(medians[c])) for c in w}
    ranked = sorted(deltas.items(), key=lambda kv: -abs(kv[1]))
    out = []
    for comp, d in ranked:
        if math.isclose(d, 0.0, abs_tol=1e-9) and len(out) >= 1:
            continue
        out.append(phrase(comp, d >= 0, row, market))
        if len(out) == 3:
            break
    while len(out) < 3:
        out.append("")
    return out[0], out[1], out[2]
