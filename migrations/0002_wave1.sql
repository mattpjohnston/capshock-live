CREATE TABLE settlement_periods (
  start_time TEXT PRIMARY KEY,
  settlement_date TEXT NOT NULL,
  settlement_period INTEGER NOT NULL CHECK (settlement_period BETWEEN 1 AND 50),
  price_gbp_mwh REAL,
  volume_mwh REAL,
  wind_mw REAL,
  gas_mw REAL,
  demand_mw REAL,
  curtailment_mwh REAL,
  curtailment_gbp_hr REAL,
  curtailment_acceptances INTEGER,
  source TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE pro_entitlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stripe_session_id TEXT UNIQUE NOT NULL,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  email TEXT,
  plan TEXT NOT NULL CHECK (plan IN ('monthly','yearly')),
  access_token TEXT UNIQUE NOT NULL,
  alert_below REAL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE INDEX pro_subscription ON pro_entitlements(stripe_subscription_id);

-- Stripe may deliver the cancellation before the original checkout.
CREATE TABLE stripe_cancelled_subscriptions (
  subscription_id TEXT PRIMARY KEY
) STRICT;
