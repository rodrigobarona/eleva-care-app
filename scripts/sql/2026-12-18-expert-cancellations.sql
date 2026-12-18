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

-- Packs cancelled before this change were refunded in full (or never paid).
UPDATE pack_purchases
   SET refunded_amount = COALESCE(gross_amount, 0),
       cancelled_at = COALESCE(cancelled_at, "updatedAt")
 WHERE status = 'cancelled'
   AND refunded_amount = 0;

-- Meetings already refunded in full keep their full amount as refunded.
UPDATE meetings
   SET refunded_amount = COALESCE("stripeAmount", 0)
 WHERE "stripePaymentStatus" = 'refunded'
   AND refunded_amount = 0
   AND "stripeAmount" IS NOT NULL;

-- One-off: the Dec 23 session of the pack cancelled and refunded by hand on
-- 2026-12-18 (pack 576a020e…), recorded as a cancellation.
UPDATE meetings
   SET cancelled_at = '2026-12-18 22:40:00',
       cancellation_reason = 'other',
       cancellation_note = 'Pack cancelled and refunded in full (manual, 2026-12-18)'
 WHERE id = 'd2beb424-3fab-4138-ad30-070363129ed8'
   AND cancelled_at IS NULL;
UPDATE pack_purchases
   SET stripe_refund_id = 're_3Uo2ixK5Ap4Um3Sp1wwvgJRb',
       cancellation_reason = 'other',
       cancellation_note = 'Cancelled and refunded in full (manual, 2026-12-18)'
 WHERE id = '576a020e-f50f-4544-8096-3abb90d5690a'
   AND stripe_refund_id IS NULL;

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
