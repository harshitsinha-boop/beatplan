"""Bangalore (Zomato): clean, de-duplicate, segment, flag chains, tech-readiness propensity, ICP score + tiers.

Rows repeat across Zomato listing types, so we de-duplicate on (name, address) and report before/after.
The huge reviews_list / menu_item columns and the phone column are never read. Phone numbers are never used.

Propensity model: predicts `online_order` (a proxy for "already uses restaurant tech") WITHOUT using
online_order (or the listing types, which leak it) as a feature. Every restaurant's propensity comes from
5-fold cross-validation grouped by restaurant name, so no restaurant (or chain sibling) is scored by a model
that saw it.

Writes data/interim/india.pkl, data/interim/india_localities.pkl and data/interim/india_stats.json.
"""
from __future__ import annotations

import json
import re

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold, GroupShuffleSplit

from common import INTERIM, approximate_spot, percentile_rank, raw_path
from scoring import TIER_A, TIER_B, icp_from_parts, reasons_for, tier_of

COLS = ["address", "name", "online_order", "book_table", "rate", "votes", "location", "rest_type", "cuisines",
        "approx_cost(for two people)", "listed_in(type)", "listed_in(city)"]


def fix_text(s):
    """Undo the UTF-8-read-as-Latin-1 mojibake in some Zomato names and addresses.

    The same restaurant can appear with the damage applied a different number of times on different listing
    rows ('CafÃ©', 'CafÃÂ©', ...), which would also hide duplicates from the (name, address) de-dup, so we undo it
    repeatedly until the text stops changing, then map stray Windows-1252 punctuation (e.g. \x92) to real characters.
    """
    if not isinstance(s, str):
        return s
    for _ in range(40):
        if "Ã" not in s and "Â" not in s:
            break
        try:
            t = s.encode("latin-1").decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            break
        if t == s:
            break
        s = t

    def c1(ch):
        if "\x80" <= ch <= "\x9f":
            try:
                return bytes([ord(ch)]).decode("cp1252")
            except UnicodeDecodeError:
                return ""
        return ch
    return "".join(c1(ch) for ch in s)


def norm_name(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(s).lower()).strip()


def parse_rate(v):
    v = str(v).strip()
    if v in ("NEW",):
        return np.nan, True
    m = re.match(r"^(\d(?:\.\d)?)\s*/\s*5", v)
    return (float(m.group(1)), False) if m else (np.nan, False)


def segment_of(rest_type: str) -> str:
    rt = str(rest_type or "")
    toks = [t.strip() for t in rt.split(",")]
    has = lambda *names: any(t in names for t in toks)  # noqa: E731
    if has("Bar", "Pub", "Microbrewery", "Lounge", "Club"):
        return "Bar / pub"
    if has("Fine Dining"):
        return "Fine dining"
    if rt in ("Delivery", "Takeaway, Delivery", "Delivery, Takeaway") or toks == ["Delivery"]:
        return "Cloud kitchen / delivery"
    if has("Casual Dining", "Dhaba", "Pop Up"):
        return "Casual dining"
    if has("Cafe", "Dessert Parlor", "Bakery", "Beverage Shop", "Sweet Shop", "Confectionery", "Irani Cafee"):
        return "Cafe"
    return "QSR"  # Quick Bites, Food Court, Kiosk, Takeaway, Food Truck, Mess, Bhojanalya, Meat Shop, …


def cost_band(c):
    if pd.isna(c):
        return "Unknown"
    return "Budget (<₹300)" if c < 300 else "Mid (₹300–699)" if c < 700 else "Premium (₹700–1,499)" if c < 1500 else "Fine (₹1,500+)"


def main():
    raw = pd.read_csv(raw_path("zomato.csv"), usecols=COLS)
    rows_in = len(raw)
    raw["name"] = raw["name"].map(fix_text).str.strip()
    raw["address"] = raw["address"].map(fix_text).str.strip()
    parsed = raw["rate"].map(parse_rate)
    raw["rating"] = [p[0] for p in parsed]
    raw["is_new"] = [p[1] for p in parsed]
    raw["cost"] = pd.to_numeric(raw["approx_cost(for two people)"].astype(str).str.replace(",", ""), errors="coerce")
    raw["oo"] = (raw["online_order"] == "Yes").astype(int)
    raw["bt"] = (raw["book_table"] == "Yes").astype(int)

    def mode(s):
        s = s.dropna()
        return s.mode().iloc[0] if len(s) else None

    g = raw.groupby(["name", "address"], sort=True)
    conflicts = int((g["oo"].nunique() > 1).sum())
    df = g.agg(online_order=("oo", "mean"), book_table=("bt", "max"), rating=("rating", "median"),
               is_new=("is_new", "max"), votes=("votes", "max"), locality=("location", mode),
               rest_type=("rest_type", mode), cuisines=("cuisines", mode), cost_for_two=("cost", "median"),
               zone=("listed_in(city)", mode), listings=("listed_in(type)", lambda s: ", ".join(sorted(set(s)))),
               listing_rows=("oo", "size")).reset_index()
    df["online_order"] = (df["online_order"] >= 0.5).astype(int)  # majority vote; tie -> Yes
    rows_unique = len(df)
    no_loc = int(df["locality"].isna().sum())
    df = df[df["locality"].notna()].reset_index(drop=True)
    df["id"] = [f"blr-{i + 1:05d}" for i in range(len(df))]

    # Chains: the same (normalised) name at 3+ different addresses in Bangalore.
    df["name_key"] = df["name"].map(norm_name)
    df["outlets"] = df.groupby("name_key")["id"].transform("count").astype(int)
    df["chain"] = (df["outlets"] >= 3).astype(int)
    df["segment"] = df["rest_type"].map(segment_of)
    df["cuisine_count"] = df["cuisines"].fillna("").map(lambda s: len([c for c in s.split(",") if c.strip()]))
    df["cost_band"] = df["cost_for_two"].map(cost_band)
    df["votes"] = df["votes"].fillna(0).astype(int)

    # Locality coordinates (geocoded once per locality) -> approximate spot per restaurant.
    loc = pd.read_csv(INTERIM / "locality_coords.csv")
    df = df.merge(loc[["locality", "lat", "lon", "source"]].rename(columns={"lat": "loc_lat", "lon": "loc_lon", "source": "loc_source"}),
                  on="locality", how="left")
    unplaced = int(df["loc_lat"].isna().sum())
    df = df[df["loc_lat"].notna()].reset_index(drop=True)
    spots = [approximate_spot(i, la, lo) for i, la, lo in zip(df["id"], df["loc_lat"], df["loc_lon"])]
    df["approx_lat"] = [s[0] for s in spots]
    df["approx_lon"] = [s[1] for s in spots]
    df["locality_density"] = df.groupby("locality")["id"].transform("count")

    # ---------------- tech-readiness propensity (proxy label: online_order) ----------------
    feats = pd.DataFrame(index=df.index)
    feats["log_votes"] = np.log1p(df["votes"])
    feats["rating"] = df["rating"].fillna(df["rating"].median())
    feats["rating_missing"] = df["rating"].isna().astype(int)
    feats["is_new"] = df["is_new"].astype(int)
    feats["log_cost"] = np.log(df["cost_for_two"].fillna(df["cost_for_two"].median()).clip(lower=40))
    feats["cost_missing"] = df["cost_for_two"].isna().astype(int)
    feats["cuisine_count"] = df["cuisine_count"]
    feats["book_table"] = df["book_table"]
    feats["log_outlets"] = np.log(df["outlets"])
    feats["log_locality_density"] = np.log(df["locality_density"])
    for s in sorted(df["segment"].unique()):
        feats[f"seg_{s}"] = (df["segment"] == s).astype(int)
    rt_tokens = df["rest_type"].fillna("").str.split(", ").explode().str.strip()
    for t in rt_tokens[rt_tokens != ""].value_counts().head(20).index:
        feats[f"rt_{t}"] = df["rest_type"].fillna("").str.contains(re.escape(t)).astype(int)
    cu_tokens = df["cuisines"].fillna("").str.split(",").explode().str.strip()
    for t in cu_tokens[cu_tokens != ""].value_counts().head(30).index:
        feats[f"cu_{t}"] = df["cuisines"].fillna("").str.contains(re.escape(t)).astype(int)
    assert "online_order" not in feats.columns and not any(c.startswith("listing") for c in feats.columns)
    y = df["online_order"].values
    groups = df["name_key"].values

    def model():
        return HistGradientBoostingClassifier(max_iter=300, learning_rate=0.06, max_leaf_nodes=31,
                                              l2_regularization=1.0, random_state=42)

    oof = np.zeros(len(df))
    for tr, te in GroupKFold(n_splits=5).split(feats, y, groups):
        m = model().fit(feats.iloc[tr], y[tr])
        oof[te] = m.predict_proba(feats.iloc[te])[:, 1]
    tr, te = next(GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=42).split(feats, y, groups))
    m = model().fit(feats.iloc[tr], y[tr])
    auc_holdout = roc_auc_score(y[te], m.predict_proba(feats.iloc[te])[:, 1])
    auc_oof = roc_auc_score(y, oof)
    auc_votes_rule = roc_auc_score(y, df["votes"])  # the simple rule a manager might use: "popular = tech-ready"
    df["propensity"] = oof.round(4)

    # ---------------- transparent ICP score ----------------
    parts = pd.DataFrame(index=df.index)
    o = df["outlets"]
    parts["outlets"] = np.select([o == 1, o == 2, o <= 10, o <= 20], [40, 75, 100, 60], 15)
    c = df["cost_for_two"]
    parts["cost"] = np.select([c.isna(), c < 250, c < 500, c < 1200, c < 2500], [50, 30, 60, 100, 85], 70)
    parts["popularity"] = (percentile_rank(np.log1p(df["votes"])) * 100).round(1)
    r = df["rating"]
    parts["rating"] = np.select([df["is_new"] & r.isna(), r.isna(), r >= 4.2, r >= 3.8, r >= 3.4], [55, 45, 100, 80, 60], 35)
    cc = df["cuisine_count"]
    parts["breadth"] = np.select([cc <= 1, cc == 2, cc == 3], [40, 65, 85], 100)
    parts["booking"] = np.where(df["book_table"] == 1, 100, 40)
    parts["propensity"] = (df["propensity"] * 100).round(1)
    df = pd.concat([df, parts.add_suffix("_pts")], axis=1)
    df["fit_score"], df["icp_score"] = icp_from_parts(parts, market="blr")
    df["tier"] = df["icp_score"].map(tier_of)
    medians = parts.median()
    reasons = [reasons_for(parts.loc[i], medians, df.loc[i], market="blr") for i in df.index]
    df["reason_1"], df["reason_2"], df["reason_3"] = zip(*reasons)

    # ---------------- localities table rows ----------------
    ab = df[df["tier"].isin(["A", "B"])]
    locs = (df.groupby("locality").agg(lat=("loc_lat", "first"), lon=("loc_lon", "first"), source=("loc_source", "first"),
                                       n_accounts=("id", "count"), n_a=("tier", lambda s: int((s == "A").sum())),
                                       n_b=("tier", lambda s: int((s == "B").sum())), n_c=("tier", lambda s: int((s == "C").sum())))
            .reset_index())
    locs["potential"] = locs["locality"].map(ab.groupby("locality")["icp_score"].sum()).fillna(0).round(1)
    locs = locs.merge(loc[["locality", "display_name"]], on="locality", how="left")

    lift_a = df.loc[df.tier == "A", "online_order"].mean() / max(1e-9, df.loc[df.tier == "C", "online_order"].mean())
    stats = dict(rows_in=rows_in, rows_unique=rows_unique, conflicts_online_order=conflicts, dropped_no_locality=no_loc,
                 dropped_unplaced=unplaced, accounts=len(df), localities=int(df["locality"].nunique()),
                 chains=int(df.loc[df.chain == 1, "name_key"].nunique()), chain_accounts=int(df["chain"].sum()),
                 auc_oof=round(float(auc_oof), 4), auc_holdout=round(float(auc_holdout), 4),
                 auc_votes_rule=round(float(auc_votes_rule), 4), online_share=round(float(y.mean()), 4),
                 tier_counts=df["tier"].value_counts().to_dict(), lift_a_vs_c=round(float(lift_a), 3),
                 tech_share_a=round(float(df.loc[df.tier == "A", "online_order"].mean()), 4),
                 tech_share_c=round(float(df.loc[df.tier == "C", "online_order"].mean()), 4),
                 n_features=int(feats.shape[1]), tier_thresholds=dict(A=TIER_A, B=TIER_B),
                 segments=df["segment"].value_counts().to_dict())
    df.to_pickle(INTERIM / "india.pkl")
    locs.to_pickle(INTERIM / "india_localities.pkl")
    (INTERIM / "india_stats.json").write_text(json.dumps(stats, indent=1, default=int))
    print(json.dumps(stats, indent=1, default=int))


if __name__ == "__main__":
    main()
