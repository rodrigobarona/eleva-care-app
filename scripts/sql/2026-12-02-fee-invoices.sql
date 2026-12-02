-- Service-fee invoices (TOConline), phase 1: experts' invoice details and the
-- invoices themselves. Idempotent: safe to run more than once. Matches
-- drizzle/schema.ts (ExpertBillingProfileTable, PlatformFeeInvoiceTable).

CREATE TABLE IF NOT EXISTS expert_billing_profiles (
  clerk_user_id         text PRIMARY KEY,
  legal_name            text NOT NULL DEFAULT '',
  tax_id                text NOT NULL DEFAULT '',
  address_line          text NOT NULL DEFAULT '',
  postcode              text NOT NULL DEFAULT '',
  city                  text NOT NULL DEFAULT '',
  country               text NOT NULL DEFAULT 'PT',
  invoice_email         text NOT NULL DEFAULT ''
                        CONSTRAINT expert_billing_profiles_email_lower_check
                        CHECK (invoice_email = lower(invoice_email)),
  toconline_customer_id text,
  status                text NOT NULL DEFAULT 'pending'
                        CONSTRAINT expert_billing_profiles_status_check
                        CHECK (status IN ('pending', 'confirmed')),
  source                text NOT NULL DEFAULT 'expert'
                        CONSTRAINT expert_billing_profiles_source_check
                        CHECK (source IN ('expert', 'toconline', 'admin')),
  confirmed_at          timestamptz,
  confirmed_by          text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_fee_invoices (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_clerk_user_id     text NOT NULL,
  payment_transfer_id      integer REFERENCES payment_transfers (id),
  pack_purchase_id         uuid REFERENCES pack_purchases (id),
  stripe_charge_id         text,
  stripe_payment_intent_id text,
  currency                 text NOT NULL DEFAULT 'eur',
  gross_amount             integer NOT NULL
                           CONSTRAINT platform_fee_invoices_gross_check CHECK (gross_amount >= 0),
  net_amount               integer NOT NULL
                           CONSTRAINT platform_fee_invoices_net_check CHECK (net_amount >= 0),
  vat_amount               integer NOT NULL
                           CONSTRAINT platform_fee_invoices_vat_check CHECK (vat_amount >= 0),
  invoice_date             date NOT NULL,
  status                   text NOT NULL DEFAULT 'issued'
                           CONSTRAINT platform_fee_invoices_status_check
                           CHECK (status IN ('issued', 'voided')),
  origin                   text NOT NULL DEFAULT 'app'
                           CONSTRAINT platform_fee_invoices_origin_check
                           CHECK (origin IN ('import', 'app')),
  toconline_document_id    text NOT NULL,
  toconline_document_no    text NOT NULL,
  toconline_customer_id    text,
  toconline_receipt_id     text,
  toconline_receipt_no     text,
  at_status                text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_fee_invoices_toconline_document_key UNIQUE (toconline_document_id),
  CONSTRAINT platform_fee_invoices_payment_transfer_key UNIQUE (payment_transfer_id),
  CONSTRAINT platform_fee_invoices_pack_purchase_key UNIQUE (pack_purchase_id),
  CONSTRAINT platform_fee_invoices_stripe_charge_key UNIQUE (stripe_charge_id),
  -- An invoice is for a session or for a pack sale, never both.
  CONSTRAINT platform_fee_invoices_one_source_check
    CHECK (payment_transfer_id IS NULL OR pack_purchase_id IS NULL)
);

CREATE INDEX IF NOT EXISTS platform_fee_invoices_expert_date_idx
  ON platform_fee_invoices (expert_clerk_user_id, invoice_date);
CREATE INDEX IF NOT EXISTS platform_fee_invoices_payment_intent_idx
  ON platform_fee_invoices (stripe_payment_intent_id);

-- Verification (expect 15 and 21 columns, and 0 rows right after creating):
--   SELECT table_name, count(*) AS columns FROM information_schema.columns
--    WHERE table_name IN ('expert_billing_profiles', 'platform_fee_invoices')
--    GROUP BY table_name ORDER BY table_name;
--   SELECT (SELECT count(*) FROM expert_billing_profiles) AS profiles,
--          (SELECT count(*) FROM platform_fee_invoices) AS invoices;
