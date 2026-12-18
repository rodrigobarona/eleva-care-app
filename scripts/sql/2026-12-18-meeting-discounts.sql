-- A booking's price before a discount code, and the code used.
-- Run BEFORE deploying the code that reads these columns.
-- Idempotent: safe to run more than once. Matches drizzle/schema.ts (MeetingTable).

ALTER TABLE meetings ADD COLUMN IF NOT EXISTS list_amount integer;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS discount_code text;

-- Verification (expect 2):
--   SELECT count(*) FROM information_schema.columns
--    WHERE table_name = 'meetings' AND column_name IN ('list_amount', 'discount_code');
