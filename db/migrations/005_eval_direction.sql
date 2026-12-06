-- Some targets are ceilings (territory balance CV, phone numbers found): pass when value <= target.
ALTER TABLE eval_results ADD COLUMN IF NOT EXISTS lower_is_better BOOLEAN NOT NULL DEFAULT FALSE;
