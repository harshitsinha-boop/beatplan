-- What a plan saved from the territory planner was built for (the precomputed plans need no row here).
CREATE TABLE IF NOT EXISTS plan_meta (
  plan_id     TEXT PRIMARY KEY,                 -- blr-custom
  n_reps      INTEGER NOT NULL,
  tiers       TEXT NOT NULL,                    -- AB | A
  segments    TEXT NOT NULL DEFAULT '',         -- comma-separated; '' = every segment
  moved       INTEGER NOT NULL DEFAULT 0,       -- localities moved by hand from the solver's split
  cv          DOUBLE PRECISION NOT NULL,
  saved_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
