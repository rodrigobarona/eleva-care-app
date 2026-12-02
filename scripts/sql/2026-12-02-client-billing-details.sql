-- What clients gave at checkout for their invoice (tax number, name on the
-- payment, billing address) and what they paid, one row per paid Checkout.
-- Idempotent: safe to run more than once. Matches drizzle/schema.ts
-- (ClientBillingDetailsTable).

CREATE TABLE IF NOT EXISTS client_billing_details (
  stripe_checkout_session_id text PRIMARY KEY,
  stripe_payment_intent_id   text,
  amount_total               integer NOT NULL
                             CONSTRAINT client_billing_details_amount_check CHECK (amount_total > 0),
  amount_refunded            integer NOT NULL DEFAULT 0
                             CONSTRAINT client_billing_details_refunded_check CHECK (amount_refunded >= 0),
  currency                   text NOT NULL DEFAULT 'eur',
  tax_id                     text NOT NULL DEFAULT '',
  billing_name               text NOT NULL DEFAULT '',
  address_line1              text NOT NULL DEFAULT '',
  address_line2              text NOT NULL DEFAULT '',
  postcode                   text NOT NULL DEFAULT '',
  city                       text NOT NULL DEFAULT '',
  region                     text NOT NULL DEFAULT '',
  country                    text NOT NULL DEFAULT '',
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now()
);

-- For a table created before refunds were tracked.
ALTER TABLE client_billing_details
  ADD COLUMN IF NOT EXISTS amount_refunded integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS client_billing_details_payment_intent_idx
  ON client_billing_details (stripe_payment_intent_id);

-- Verification (expect 15 columns):
--   SELECT count(*) AS columns FROM information_schema.columns
--    WHERE table_name = 'client_billing_details';
--   SELECT count(*) AS rows, count(*) FILTER (WHERE tax_id <> '') AS with_tax_number
--     FROM client_billing_details;
