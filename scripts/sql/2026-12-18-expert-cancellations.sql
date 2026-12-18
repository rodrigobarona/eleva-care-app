-- Expert cancellations and refunds, pack payout hold.
-- Run BEFORE deploying the code that reads these columns.
-- Idempotent: safe to run more than once. Matches drizzle/schema.ts
-- (MeetingTable, PackPurchaseTable).

-- Meetings: cancellation, calendar event, pack link
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS google_calendar_event_id text;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS pack_purchase_id uuid;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS cancelled_by text;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS cancellation_reason text;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS cancellation_note text;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS refunded_amount integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS meetings_pack_purchase_id_idx ON meetings (pack_purchase_id);

-- Pack purchases: payout hold, refunds, cancellation
ALTER TABLE pack_purchases ADD COLUMN IF NOT EXISTS payout_held boolean NOT NULL DEFAULT false;
ALTER TABLE pack_purchases ADD COLUMN IF NOT EXISTS refunded_amount integer NOT NULL DEFAULT 0;
ALTER TABLE pack_purchases ADD COLUMN IF NOT EXISTS stripe_refund_id text;
ALTER TABLE pack_purchases ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
ALTER TABLE pack_purchases ADD COLUMN IF NOT EXISTS cancellation_reason text;
ALTER TABLE pack_purchases ADD COLUMN IF NOT EXISTS cancellation_note text;

-- Paid packs cancelled before this change were refunded in full.
UPDATE pack_purchases
   SET refunded_amount = COALESCE(gross_amount, 0),
       cancelled_at = COALESCE(cancelled_at, "updatedAt")
 WHERE status = 'cancelled'
   AND stripe_payment_intent_id IS NOT NULL
   AND refunded_amount = 0;

-- Meetings already refunded in full keep their full amount as refunded.
UPDATE meetings
   SET refunded_amount = COALESCE("stripeAmount", 0)
 WHERE "stripePaymentStatus" = 'refunded'
   AND refunded_amount = 0
   AND "stripeAmount" IS NOT NULL;

-- Verification (expect 7 and 6):
--   SELECT count(*) AS meeting_columns FROM information_schema.columns
--    WHERE table_name = 'meetings'
--      AND column_name IN ('google_calendar_event_id', 'pack_purchase_id', 'cancelled_at',
--                          'cancelled_by', 'cancellation_reason', 'cancellation_note',
--                          'refunded_amount');
--   SELECT count(*) AS pack_columns FROM information_schema.columns
--    WHERE table_name = 'pack_purchases'
--      AND column_name IN ('payout_held', 'refunded_amount', 'stripe_refund_id',
--                          'cancelled_at', 'cancellation_reason', 'cancellation_note');
--   SELECT status, count(*), sum(refunded_amount) AS refunded
--     FROM pack_purchases GROUP BY status ORDER BY status;
