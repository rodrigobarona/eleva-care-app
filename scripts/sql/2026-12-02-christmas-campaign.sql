-- Christmas 2026 thank-you campaign: experts' notes, recipients, unsubscribes.
-- Idempotent: safe to run more than once. Matches drizzle/schema.ts
-- (CampaignExpertNoteTable, CampaignRecipientTable, EmailUnsubscribeTable).

CREATE TABLE IF NOT EXISTS campaign_expert_notes (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign             text NOT NULL,
  expert_clerk_user_id text NOT NULL,
  note_pt              text NOT NULL DEFAULT '',
  note_en              text NOT NULL DEFAULT '',
  status               text NOT NULL DEFAULT 'draft'
                       CONSTRAINT campaign_expert_notes_status_check
                       CHECK (status IN ('draft', 'approved', 'declined')),
  approved_at          timestamptz,
  approved_by          text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT campaign_expert_notes_campaign_expert_key UNIQUE (campaign, expert_clerk_user_id)
);

CREATE TABLE IF NOT EXISTS campaign_recipients (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign        text NOT NULL,
  email           text NOT NULL CONSTRAINT campaign_recipients_email_lower_check
                  CHECK (email = lower(email)),
  locale_override text CONSTRAINT campaign_recipients_locale_override_check
                  CHECK (locale_override IN ('pt', 'en')),
  excluded        boolean NOT NULL DEFAULT false,
  send_status     text CONSTRAINT campaign_recipients_send_status_check
                  CHECK (send_status IN ('sending', 'sent', 'failed')),
  resend_id       text,
  error           text,
  sent_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT campaign_recipients_campaign_email_key UNIQUE (campaign, email)
);

CREATE TABLE IF NOT EXISTS email_unsubscribes (
  email      text PRIMARY KEY CONSTRAINT email_unsubscribes_email_lower_check
             CHECK (email = lower(email)),
  source     text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The six experts with past clients get a draft note to approve (text from
-- _docs/campaigns/christmas-2026/expert-notes.md). Profiles are matched by
-- name (case, accents and a trailing ", PT" ignored), and only the profile
-- whose user has meetings: an old duplicate "Patricia Mota" has none.
-- Existing notes are left alone, so a re-run never overwrites an edit.
INSERT INTO campaign_expert_notes (campaign, expert_clerk_user_id, note_pt, note_en, status)
SELECT 'christmas-2026', p."clerkUserId", v.note_pt, v.note_en, 'draft'
FROM (VALUES
    ('Patricia Mota',
     'Passo os meus dias entre a investigação e a prática, mas quem mais me ensina são as pessoas que acompanho. Agradeço-lhe a confiança e o empenho que pôs em cuidar de si este ano. Desejo-lhe um Natal com tempo para descansar e estar com quem mais gosta — e um 2027 em que o seu corpo se sinta forte e em casa.',
     'I spend my days between research and practice, but the people I work with teach me the most. Thank you for your trust and for the commitment you put into caring for yourself this year. I wish you a Christmas with time to rest and be with the people you love — and a 2027 in which your body feels strong and at home.'),
    ('Raquel Cristóvão',
     'Ao fim de mais de quinze anos de prática, continuo a acreditar que o melhor cuidado nasce da escuta e da confiança. Agradeço-lhe ter-me deixado fazer parte do seu caminho este ano. Que estas festas lhe tragam descanso, boa companhia e pequenos momentos só seus. Feliz Natal e um 2027 com muita saúde!',
     'After more than fifteen years of practice, I still believe the best care starts with listening and trust. Thank you for letting me be part of your path this year. May these holidays bring you rest, good company and small moments just for you. Merry Christmas and a very healthy 2027!'),
    ('Madalena Pinto Coelho',
     'Acredito que conhecer o próprio corpo é uma das formas mais bonitas de cuidado — e foi um gosto partilhar esse caminho consigo este ano. Agradeço-lhe a confiança e a dedicação. Desejo-lhe um Natal sereno, com tempo para si e para os seus, e um Ano Novo em que continue a ouvir o seu corpo com carinho.',
     'I believe knowing your own body is one of the most beautiful forms of care — and it was a joy to share that path with you this year. Thank you for your trust and dedication. I wish you a calm Christmas, with time for yourself and your loved ones, and a New Year in which you keep listening to your body with kindness.'),
    ('Julio Castro Soares',
     'O Natal é também a mesa partilhada — e espero que a sua esteja cheia de sabor, de conversa e de boa companhia. Agradeço-lhe a confiança que depositou em mim este ano. Aproveite estes dias sem culpas nem contas: o equilíbrio constrói-se no dia a dia, não numa ceia. Boas festas e um 2027 com muita saúde e energia!',
     'Christmas is also about the shared table — I hope yours is full of flavour, conversation and good company. Thank you for the trust you placed in me this year. Enjoy these days without guilt or counting: balance is built day by day, not in one dinner. Happy holidays and a 2027 full of health and energy!'),
    ('Joana Rocha',
     'Cada pessoa que acompanho traz uma história única, e foi um privilégio fazer parte da sua este ano. Agradeço-lhe a confiança. Desejo-lhe um Natal cheio de aconchego, com tempo para abrandar e cuidar de si, e um 2027 leve, com força e muita saúde.',
     'Everyone I work with brings a unique story, and it was a privilege to be part of yours this year. Thank you for your trust. I wish you a cosy Christmas, with time to slow down and look after yourself, and a light, strong and healthy 2027.'),
    ('Jessica Margarido',
     'Há caminhos que se tornam mais leves quando não se fazem sozinhos — e foi uma honra fazer parte do seu este ano. Agradeço-lhe a confiança e a coragem que trouxe a cada sessão. Desejo-lhe um Natal tranquilo, rodeado de carinho, e um 2027 com saúde, serenidade e muitos motivos para sorrir.',
     'Some paths feel lighter when you don''t walk them alone — and it was an honour to be part of yours this year. Thank you for your trust and the courage you brought to every session. I wish you a peaceful Christmas surrounded by warmth, and a 2027 full of health, calm and many reasons to smile.')
) AS v(full_name, note_pt, note_en)
JOIN profiles p
  ON translate(
           lower(regexp_replace(regexp_replace(trim(p."firstName" || ' ' || p."lastName"), ',\s*pt\s*$', '', 'i'), '\s+', ' ', 'g')),
           'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')
   = translate(
           lower(regexp_replace(regexp_replace(trim(v.full_name), ',\s*pt\s*$', '', 'i'), '\s+', ' ', 'g')),
           'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')
WHERE EXISTS (SELECT 1 FROM meetings m WHERE m."clerkUserId" = p."clerkUserId")
ON CONFLICT (campaign, expert_clerk_user_id) DO NOTHING;

-- Check 1: the three tables with their column counts (expect 10, 11, 3).
SELECT table_name, count(*) AS columns
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('campaign_expert_notes', 'campaign_recipients', 'email_unsubscribes')
GROUP BY table_name
ORDER BY table_name;

-- Check 2: one row per expert, each with a note (expect 6 rows, status 'draft',
-- no NULL clerk ids; a NULL means that name matched no profile with meetings).
SELECT v.full_name,
       n.expert_clerk_user_id,
       n.status,
       length(n.note_pt) AS pt_chars,
       length(n.note_en) AS en_chars,
       (SELECT count(*) FROM meetings m WHERE m."clerkUserId" = n.expert_clerk_user_id) AS meetings
FROM (VALUES
    ('Patricia Mota'),
    ('Raquel Cristóvão'),
    ('Madalena Pinto Coelho'),
    ('Julio Castro Soares'),
    ('Joana Rocha'),
    ('Jessica Margarido')
) AS v(full_name)
LEFT JOIN profiles p
  ON translate(
           lower(regexp_replace(regexp_replace(trim(p."firstName" || ' ' || p."lastName"), ',\s*pt\s*$', '', 'i'), '\s+', ' ', 'g')),
           'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')
   = translate(
           lower(regexp_replace(regexp_replace(trim(v.full_name), ',\s*pt\s*$', '', 'i'), '\s+', ' ', 'g')),
           'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')
 AND EXISTS (SELECT 1 FROM meetings m WHERE m."clerkUserId" = p."clerkUserId")
LEFT JOIN campaign_expert_notes n
  ON n.campaign = 'christmas-2026' AND n.expert_clerk_user_id = p."clerkUserId"
ORDER BY v.full_name;
