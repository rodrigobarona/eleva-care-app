-- Multilingual expert content + languages kept through the booking flow.
-- Idempotent and additive (new nullable or defaulted columns only).

-- Expert-authored content: originals stay in their columns; other languages
-- in `translations` (see lib/i18n/content.ts).
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS content_locale text NOT NULL DEFAULT 'en';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS languages text[] NOT NULL DEFAULT '{en,pt}';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE events ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE session_packs ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Languages people use: the expert's own choice, and each client's language
-- at booking / pack purchase (for their emails).
ALTER TABLE users ADD COLUMN IF NOT EXISTS locale text;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS locale text;
ALTER TABLE slot_reservations ADD COLUMN IF NOT EXISTS locale text;
ALTER TABLE pack_purchases ADD COLUMN IF NOT EXISTS locale text;

-- Patricia Mota also offers Brazilian Portuguese and Spanish.
UPDATE profiles SET languages = '{en,pt,br,es}'
WHERE "clerkUserId" = 'user_2tYRmKEdAbmZUJUDPvkIzzdnMvq';
