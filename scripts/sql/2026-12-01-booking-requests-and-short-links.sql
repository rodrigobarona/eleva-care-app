-- Booking requests ("ask for a time") and short links (eleva.care/i/<code>).
-- Idempotent: safe to run more than once. Matches drizzle/schema.ts
-- (ShortLinkTable, BookingRequestTable).

CREATE TABLE IF NOT EXISTS short_links (
  code        text PRIMARY KEY,
  target_url  text NOT NULL,
  created_by  text,
  expires_at  timestamp,
  created_at  timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS short_links_created_by_idx ON short_links (created_by);

CREATE TABLE IF NOT EXISTS booking_requests (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_clerk_user_id text NOT NULL,
  event_id             uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  guest_name           text NOT NULL,
  guest_email          text NOT NULL,
  guest_phone          text,
  preferred_days       text[] NOT NULL DEFAULT '{}',
  preferred_times      text[] NOT NULL DEFAULT '{}',
  notes                text,
  timezone             text,
  locale               text,
  status               text NOT NULL DEFAULT 'new',
  offered_start_time   timestamp,
  offered_link         text,
  responded_at         timestamp,
  created_at           timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_requests_expert_status_idx
  ON booking_requests (expert_clerk_user_id, status);
CREATE INDEX IF NOT EXISTS booking_requests_guest_email_idx
  ON booking_requests (guest_email);
-- One open request per client and service (the API updates it instead).
CREATE UNIQUE INDEX IF NOT EXISTS booking_requests_open_unique
  ON booking_requests (event_id, guest_email) WHERE status = 'new';

-- Check: both tables with their columns
SELECT table_name, count(*) AS columns
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name IN ('short_links', 'booking_requests')
GROUP BY table_name
ORDER BY table_name;
