-- Keep the time a settlement period was first recorded separately from later
-- revisions. Existing rows were last recorded at updated_at.
ALTER TABLE settlement_periods ADD COLUMN first_recorded_at TEXT;

UPDATE settlement_periods
SET first_recorded_at = updated_at
WHERE first_recorded_at IS NULL;
