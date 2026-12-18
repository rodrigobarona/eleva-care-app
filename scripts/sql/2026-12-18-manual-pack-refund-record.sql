-- Records the pack cancelled and refunded by hand on 2026-12-18 (before the
-- feature existed) the way the app now records cancellations.
-- Run AFTER 2026-12-18-expert-cancellations.sql. Idempotent.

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

-- Verification (expect one row each, with the reason set):
--   SELECT id, cancelled_at, cancellation_reason FROM meetings
--    WHERE id = 'd2beb424-3fab-4138-ad30-070363129ed8';
--   SELECT id, status, refunded_amount, stripe_refund_id, cancellation_reason FROM pack_purchases
--    WHERE id = '576a020e-f50f-4544-8096-3abb90d5690a';
