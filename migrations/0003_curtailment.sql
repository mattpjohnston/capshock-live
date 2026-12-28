ALTER TABLE settlement_periods ADD COLUMN curtailment_gbp REAL;

-- The old ramp method missed flat instructions and could count overlaps twice.
-- Keep the legacy column for rollback compatibility while clearing invalid estimates.
UPDATE settlement_periods
SET curtailment_mwh = NULL, curtailment_gbp_hr = NULL, curtailment_acceptances = NULL
WHERE curtailment_mwh IS NOT NULL OR curtailment_gbp_hr IS NOT NULL OR curtailment_acceptances IS NOT NULL;
