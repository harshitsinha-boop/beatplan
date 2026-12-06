-- BeatPlan domain tables. Loaded from data/processed/<table>.csv by `npm run db:load`.

-- Bangalore restaurants (Zomato, de-duplicated on name + address). Phone numbers are never stored.
CREATE TABLE IF NOT EXISTS accounts (
  id                TEXT PRIMARY KEY,
  city              TEXT NOT NULL,
  name              TEXT NOT NULL,
  address           TEXT NOT NULL DEFAULT '',
  locality          TEXT NOT NULL,
  locality_id       TEXT NOT NULL,
  zone              TEXT NOT NULL DEFAULT '',
  lat               DOUBLE PRECISION NOT NULL,   -- best position: street-matched if found, else approximate
  lon               DOUBLE PRECISION NOT NULL,
  approx_lat        DOUBLE PRECISION NOT NULL,   -- fixed spot within ~600 m of the locality centre
  approx_lon        DOUBLE PRECISION NOT NULL,
  street_lat        DOUBLE PRECISION,            -- Nominatim street match (beat-plan accounts only)
  street_lon        DOUBLE PRECISION,
  position_quality  TEXT NOT NULL,               -- 'street-matched' | 'approximate'
  segment           TEXT NOT NULL,
  rest_type         TEXT NOT NULL DEFAULT '',
  cuisines          TEXT NOT NULL DEFAULT '',
  cuisine_count     INTEGER NOT NULL,
  cost_for_two      DOUBLE PRECISION,
  cost_band         TEXT NOT NULL,
  rating            DOUBLE PRECISION,
  is_new            INTEGER NOT NULL DEFAULT 0,
  votes             INTEGER NOT NULL,
  book_table        INTEGER NOT NULL,
  online_order      INTEGER NOT NULL,            -- proxy label for tech-readiness; never a model feature
  outlets           INTEGER NOT NULL,
  chain             INTEGER NOT NULL,
  listings          TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS accounts_locality ON accounts(locality_id);

-- Riyadh (Foursquare, Kaggle) + UAE cities beyond Dubai (OpenStreetMap).
CREATE TABLE IF NOT EXISTS market_accounts (
  id                TEXT PRIMARY KEY,
  city              TEXT NOT NULL,
  city_key          TEXT NOT NULL,
  source            TEXT NOT NULL,
  name              TEXT NOT NULL,
  name_ar           TEXT NOT NULL DEFAULT '',
  cuisines          TEXT NOT NULL DEFAULT '',
  segment           TEXT NOT NULL,
  lat               DOUBLE PRECISION NOT NULL,
  lon               DOUBLE PRECISION NOT NULL,
  position_quality  TEXT NOT NULL,               -- 'source coordinates'
  locality          TEXT NOT NULL,               -- grid cell, named after the nearest OSM neighbourhood
  locality_id       TEXT NOT NULL,
  outlets           INTEGER NOT NULL,
  chain             INTEGER NOT NULL,
  brand             TEXT NOT NULL DEFAULT '',
  price_tier        TEXT NOT NULL DEFAULT '',
  rating            DOUBLE PRECISION,
  likes             INTEGER,
  photos            INTEGER,
  tips              INTEGER,
  cuisine_count     INTEGER NOT NULL,
  opening_hours     TEXT NOT NULL DEFAULT '',
  has_website       INTEGER NOT NULL DEFAULT 0,
  has_social        INTEGER NOT NULL DEFAULT 0,
  delivery_tag      INTEGER NOT NULL DEFAULT 0,
  takeaway_tag      INTEGER NOT NULL DEFAULT 0,
  tech_ready        INTEGER NOT NULL             -- proxy flag (digital footprint / OSM tags)
);
CREATE INDEX IF NOT EXISTS market_accounts_city ON market_accounts(city_key);
CREATE INDEX IF NOT EXISTS market_accounts_locality ON market_accounts(locality_id);

-- ICP score breakdown for every account in every market (same shape everywhere).
CREATE TABLE IF NOT EXISTS icp_scores (
  account_id        TEXT PRIMARY KEY,
  market            TEXT NOT NULL,               -- blr | ruh | osm
  city              TEXT NOT NULL,
  fit_score         DOUBLE PRECISION NOT NULL,   -- 0-100 weighted fit
  icp_score         DOUBLE PRECISION NOT NULL,   -- 75% fit + 25% tech-readiness
  tier              TEXT NOT NULL,               -- A | B | C
  outlets_pts       DOUBLE PRECISION,
  cost_pts          DOUBLE PRECISION,
  popularity_pts    DOUBLE PRECISION,
  rating_pts        DOUBLE PRECISION,
  breadth_pts       DOUBLE PRECISION,
  booking_pts       DOUBLE PRECISION,
  completeness_pts  DOUBLE PRECISION,
  tech_score        DOUBLE PRECISION NOT NULL,   -- 0-100: model propensity (Bangalore) or digital proxy (GCC)
  propensity        DOUBLE PRECISION,            -- Bangalore only: out-of-fold P(takes online orders)
  reason_1          TEXT NOT NULL DEFAULT '',
  reason_2          TEXT NOT NULL DEFAULT '',
  reason_3          TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS icp_city_tier ON icp_scores(city, tier);

-- Planning units: Bangalore localities (geocoded once each) and ~1.5 km grid cells for GCC cities.
CREATE TABLE IF NOT EXISTS localities (
  id            TEXT PRIMARY KEY,
  city          TEXT NOT NULL,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL,                   -- locality | grid
  lat           DOUBLE PRECISION NOT NULL,
  lon           DOUBLE PRECISION NOT NULL,
  source        TEXT NOT NULL,                   -- nominatim | zone-centroid | grid (1.5 km)
  display_name  TEXT NOT NULL DEFAULT '',
  n_accounts    INTEGER NOT NULL,
  n_a           INTEGER NOT NULL,
  n_b           INTEGER NOT NULL,
  n_c           INTEGER NOT NULL,
  potential     DOUBLE PRECISION NOT NULL         -- sum of ICP scores of A + B accounts
);
CREATE INDEX IF NOT EXISTS localities_city ON localities(city);

-- Rep territories: which planning unit belongs to which rep, per plan (e.g. blr-6 = Bangalore, 6 reps).
CREATE TABLE IF NOT EXISTS territories (
  plan_id      TEXT NOT NULL,
  city         TEXT NOT NULL,
  n_reps       INTEGER NOT NULL,
  method       TEXT NOT NULL,                    -- balanced | naive
  rep          INTEGER NOT NULL,
  locality_id  TEXT NOT NULL,
  potential    DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (plan_id, locality_id)
);

-- Ordered daily visits per rep (Mon-Fri). `positions`: which coordinates the order was optimised on.
CREATE TABLE IF NOT EXISTS beat_plans (
  plan_id     TEXT NOT NULL,
  rep         INTEGER NOT NULL,
  day         INTEGER NOT NULL,                  -- 1 = Monday … 5 = Friday
  positions   TEXT NOT NULL,                     -- street (street-matched where found) | approx (all approximate)
  source      TEXT NOT NULL,                     -- estimated (haversine + 2-opt) | ors (road network)
  seq         INTEGER NOT NULL,
  account_id  TEXT NOT NULL,
  arrive      TEXT NOT NULL,                     -- HH:MM
  depart      TEXT NOT NULL,
  leg_km      DOUBLE PRECISION NOT NULL,
  leg_min     DOUBLE PRECISION NOT NULL,
  lat         DOUBLE PRECISION NOT NULL,
  lon         DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (plan_id, rep, day, positions, source, seq)
);

-- One row per rep-day route variant: km + minutes (+ road geometry when it came from OpenRouteService).
CREATE TABLE IF NOT EXISTS beat_routes (
  plan_id      TEXT NOT NULL,
  rep          INTEGER NOT NULL,
  day          INTEGER NOT NULL,
  positions    TEXT NOT NULL,                    -- street | approx
  source       TEXT NOT NULL,                    -- estimated | ors
  order_kind   TEXT NOT NULL,                    -- optimised | random | nearest | ors-optimised
  stops        INTEGER NOT NULL,
  km           DOUBLE PRECISION NOT NULL,        -- estimated: straight-line km; ors: road km
  minutes      DOUBLE PRECISION NOT NULL,        -- estimated: modelled drive minutes; ors: road drive minutes (both + parking per stop)
  straight_km  DOUBLE PRECISION NOT NULL,        -- straight-line km of the same visit order
  geometry     TEXT NOT NULL DEFAULT '',         -- ors: [[lat,lon],…] road line; estimated: ''
  start_lat    DOUBLE PRECISION NOT NULL,
  start_lon    DOUBLE PRECISION NOT NULL,
  start_name   TEXT NOT NULL DEFAULT '',
  computed_at  TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (plan_id, rep, day, positions, source, order_kind)
);

-- Field visits. Rows with simulated = 1 are a labelled demo history; reps' real logs have simulated = 0.
CREATE TABLE IF NOT EXISTS visits (
  id          SERIAL PRIMARY KEY,
  account_id  TEXT NOT NULL,
  plan_id     TEXT NOT NULL DEFAULT '',
  rep         INTEGER,
  visited_on  DATE NOT NULL,
  outcome     TEXT NOT NULL,                     -- met_owner | demo_booked | trial_started | won | not_interested | revisit | closed
  next_step   TEXT NOT NULL DEFAULT '',
  note        TEXT NOT NULL DEFAULT '',
  simulated   INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visits_account ON visits(account_id);

-- Market sizing: Bangalore vs Riyadh vs each UAE city.
CREATE TABLE IF NOT EXISTS markets (
  city                   TEXT PRIMARY KEY,
  country                TEXT NOT NULL,
  currency               TEXT NOT NULL,
  source                 TEXT NOT NULL,
  licence                TEXT NOT NULL,
  total                  INTEGER NOT NULL,
  a_tier                 INTEGER NOT NULL,
  b_tier                 INTEGER NOT NULL,
  chain_accounts         INTEGER NOT NULL,
  chain_share            DOUBLE PRECISION NOT NULL,
  occupied_km2           INTEGER NOT NULL,       -- 1 km grid cells with at least one restaurant
  density_per_km2        DOUBLE PRECISION NOT NULL,
  tech_ready_share       DOUBLE PRECISION NOT NULL,
  tech_ready_definition  TEXT NOT NULL,
  coverage_note          TEXT NOT NULL
);

-- Numbers behind the de-dup, OSM pull, geocoding and model reports.
CREATE TABLE IF NOT EXISTS pipeline_stats (
  key     TEXT PRIMARY KEY,
  value   DOUBLE PRECISION NOT NULL,
  label   TEXT NOT NULL,
  detail  TEXT NOT NULL DEFAULT '',
  grp     TEXT NOT NULL DEFAULT ''
);
