-- Apply this migration before deploying the Worker that reads first_recorded_at.
-- Keep the time a price was first recorded separately from later revisions.
-- Rows created before their price arrived have no price time yet.
ALTER TABLE settlement_periods ADD COLUMN first_recorded_at TEXT;

UPDATE settlement_periods
SET first_recorded_at = updated_at
WHERE price_gbp_mwh IS NOT NULL AND first_recorded_at IS NULL;
