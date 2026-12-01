-- Expert setting for "ask for a time" (booking requests). Idempotent.
-- 'off' (default) | 'when_full' (only with no open times) | 'always'.
ALTER TABLE scheduling_settings
  ADD COLUMN IF NOT EXISTS booking_requests text NOT NULL DEFAULT 'off';

-- Patricia Mota (patimota): requests only when she has no open times.
UPDATE scheduling_settings
SET booking_requests = 'when_full', updated_at = now()
WHERE user_id = 'user_2tYRmKEdAbmZUJUDPvkIzzdnMvq';

-- Check
SELECT booking_requests, count(*) FROM scheduling_settings GROUP BY 1;
