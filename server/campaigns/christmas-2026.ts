import { ENV_HELPERS } from '@/config/env';
import { db } from '@/drizzle/db';
import {
  CampaignExpertNoteTable,
  CampaignRecipientTable,
  EmailUnsubscribeTable,
  EventTable,
  MeetingTable,
  PackPurchaseTable,
  ProfileTable,
  UserTable,
} from '@/drizzle/schema';
import { type ChristmasEmailProps, renderChristmasEmail } from '@/emails/campaigns/christmas-2026';
import { isAdminRole, isExpertRole } from '@/lib/auth/roles';
import { getCachedUsersByIds } from '@/lib/cache/clerk-cache';
import {
  type CampaignLocale,
  CHRISTMAS_2026,
  christmasFromAddress,
} from '@/lib/campaigns/christmas-2026';
import { sendEmail } from '@/lib/integrations/email/email';
import { buildUnsubscribeUrl, listUnsubscribeHeaders } from '@/lib/utils/server/unsubscribe-token';
import { clerkClient } from '@clerk/nextjs/server';
import { and, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { createHash } from 'node:crypto';
import 'server-only';

/**
 * Christmas 2026 campaign: who gets the email, in which language, with which
 * experts' notes, and sending it.
 *
 * Recipients are every past client: anyone with a meeting that already
 * started and wasn't refunded, and anyone who bought a pack that wasn't
 * refunded (cancelled). One email per address, with a note from each expert
 * they saw whose note is approved.
 */

const CAMPAIGN = CHRISTMAS_2026.id;

// ---------------------------------------------------------------------------
// Pure logic (unit-tested)
// ---------------------------------------------------------------------------

/** One meeting or pack purchase of a client. */
export type ClientTouch = {
  email: string;
  name: string | null;
  expertId: string | null;
  at: Date;
  /** `meetings.locale` / `pack_purchases.locale`. */
  locale: string | null;
  /** `meetings.stripeMetadata->>'locale'`. */
  metadataLocale: string | null;
  /** `meetings.timezone`. */
  timezone: string | null;
};

export type GroupedRecipient = {
  /** Lowercased. */
  email: string;
  firstName: string | null;
  /** The experts they saw, most recent first, without repeats. */
  expertIds: string[];
  /** From their bookings (before any admin override). */
  detectedLanguage: CampaignLocale;
  lastAt: Date;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trimmed and lowercased, or null when it isn't an address. */
export function normalizeEmail(raw: string | null | undefined): string | null {
  const email = raw?.trim().toLowerCase();
  return email && EMAIL_PATTERN.test(email) ? email : null;
}

/** Eleva's own addresses (including the `no-email@eleva.care` placeholder). */
export function isInternalEmail(email: string): boolean {
  return email === 'no-email@eleva.care' || email.endsWith('@eleva.care');
}

/** pt / pt-PT / pt-BR / br → pt; any other language (es, en, …) → en; empty → null. */
export function campaignLocaleFrom(value: string | null | undefined): CampaignLocale | null {
  const locale = value?.trim().toLowerCase().replace('_', '-');
  if (!locale) return null;
  if (locale === 'br' || locale === 'pt' || locale.startsWith('pt-')) return 'pt';
  return 'en';
}

const PORTUGUESE_TIMEZONES = new Set(['Europe/Lisbon', 'Atlantic/Azores', 'Atlantic/Madeira']);
const BRAZIL_TIMEZONES = new Set([
  'America/Sao_Paulo',
  'America/Noronha',
  'America/Belem',
  'America/Fortaleza',
  'America/Recife',
  'America/Araguaina',
  'America/Maceio',
  'America/Bahia',
  'America/Campo_Grande',
  'America/Cuiaba',
  'America/Santarem',
  'America/Porto_Velho',
  'America/Boa_Vista',
  'America/Manaus',
  'America/Eirunepe',
  'America/Rio_Branco',
]);

/** Portugal and Brazil → pt; any other timezone → en; none → null. */
export function campaignLocaleFromTimezone(
  timezone: string | null | undefined,
): CampaignLocale | null {
  const zone = timezone?.trim();
  if (!zone) return null;
  if (PORTUGUESE_TIMEZONES.has(zone) || BRAZIL_TIMEZONES.has(zone) || zone.startsWith('Brazil/')) {
    return 'pt';
  }
  return 'en';
}

/**
 * The client's language: the language they booked in (most recent first:
 * the booking's locale, then the one Stripe recorded), else the timezone of
 * their most recent booking, else pt. An admin's override wins.
 */
export function resolveRecipientLanguage(
  touches: Pick<ClientTouch, 'at' | 'locale' | 'metadataLocale' | 'timezone'>[],
  override?: CampaignLocale | null,
): CampaignLocale {
  if (override) return override;
  const recent = [...touches].sort((a, b) => b.at.getTime() - a.at.getTime());
  for (const touch of recent) {
    const locale = campaignLocaleFrom(touch.locale) ?? campaignLocaleFrom(touch.metadataLocale);
    if (locale) return locale;
  }
  for (const touch of recent) {
    const locale = campaignLocaleFromTimezone(touch.timezone);
    if (locale) return locale;
  }
  return 'pt';
}

/**
 * The first word of a name ("ana maria silva" → "Ana"); null when empty or
 * when it's an email address (some bookings have the address as the name).
 * All-lowercase or all-uppercase names are capitalised; others are kept.
 */
export function extractFirstName(name: string | null | undefined): string | null {
  const first = name
    ?.trim()
    .split(/\s+/)[0]
    ?.replace(/[,;.]+$/, '');
  if (!first || first.includes('@') || !/\p{L}/u.test(first)) return null;
  if (first !== first.toLowerCase() && first !== first.toUpperCase()) return first;
  return first
    .toLowerCase()
    .replace(
      /(^|[-'’])(\p{L})/gu,
      (_match, sep: string, letter: string) => sep + letter.toUpperCase(),
    );
}

/**
 * One recipient per address (lowercased), with their name, experts and
 * language. Invalid, Eleva and staff (expert/admin) addresses are dropped;
 * unsubscribed addresses are dropped and counted. Clients without a known
 * expert are dropped (there would be no note to send them).
 */
export function groupClientTouches(
  touches: ClientTouch[],
  {
    staffEmails = new Set<string>(),
    unsubscribed = new Set<string>(),
  }: { staffEmails?: Set<string>; unsubscribed?: Set<string> } = {},
): { recipients: GroupedRecipient[]; unsubscribedCount: number } {
  const byEmail = new Map<string, ClientTouch[]>();
  for (const touch of touches) {
    const email = normalizeEmail(touch.email);
    if (!email || isInternalEmail(email) || staffEmails.has(email)) continue;
    const list = byEmail.get(email) ?? [];
    list.push(touch);
    byEmail.set(email, list);
  }

  const recipients: GroupedRecipient[] = [];
  let unsubscribedCount = 0;
  for (const [email, list] of byEmail) {
    const recent = [...list].sort((a, b) => b.at.getTime() - a.at.getTime());
    const expertIds = [
      ...new Set(recent.map((touch) => touch.expertId).filter((id): id is string => Boolean(id))),
    ];
    if (expertIds.length === 0) continue;
    if (unsubscribed.has(email)) {
      unsubscribedCount += 1;
      continue;
    }
    let firstName: string | null = null;
    for (const touch of recent) {
      firstName = extractFirstName(touch.name);
      if (firstName) break;
    }
    recipients.push({
      email,
      firstName,
      expertIds,
      detectedLanguage: resolveRecipientLanguage(recent),
      lastAt: recent[0].at,
    });
  }
  recipients.sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
  return { recipients, unsubscribedCount };
}

export type RecipientStatus = 'excluded' | 'sent' | 'sending' | 'failed' | 'waiting' | 'ready';

/** Where a recipient stands, from their campaign row and their approved experts. */
export function recipientStatus(
  row: { excluded?: boolean | null; sendStatus?: string | null } | null | undefined,
  approvedExpertCount: number,
  /** Their experts whose note is still a draft: wait, so nobody's note is left out. */
  undecidedExpertCount = 0,
): RecipientStatus {
  if (row?.sendStatus === 'sent') return 'sent';
  if (row?.excluded) return 'excluded';
  if (row?.sendStatus === 'sending') return 'sending';
  if (row?.sendStatus === 'failed') return 'failed';
  return approvedExpertCount > 0 && undecidedExpertCount === 0 ? 'ready' : 'waiting';
}

/** An absolute https URL (a site-relative path is made absolute), else null. */
export function absoluteHttpsUrl(url: string | null | undefined, baseUrl: string): string | null {
  const value = url?.trim();
  if (!value) return null;
  const absolute = value.startsWith('/') ? `${baseUrl.replace(/\/$/, '')}${value}` : value;
  return /^https:\/\//i.test(absolute) ? absolute : null;
}

/** `https://eleva.care/pt/<username>` (pt) or `https://eleva.care/<username>` (en). */
export function expertProfileUrl(
  username: string | null | undefined,
  locale: CampaignLocale,
  baseUrl: string,
): string {
  const base = baseUrl.replace(/\/$/, '');
  const prefix = locale === 'pt' ? '/pt' : '';
  return username ? `${base}${prefix}/${username}` : `${base}${prefix}`;
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

export type CampaignNote = typeof CampaignExpertNoteTable.$inferSelect;

export type CampaignExpert = {
  clerkUserId: string;
  name: string;
  firstName: string;
  username: string | null;
  photoUrl: string | null;
  profileUrls: Record<CampaignLocale, string>;
  /** Clients who'll get a note from them (not excluded). */
  clientCount: number;
  note: CampaignNote | null;
};

export type CampaignRecipientView = {
  email: string;
  firstName: string | null;
  language: CampaignLocale;
  detectedLanguage: CampaignLocale;
  languageOverride: CampaignLocale | null;
  expertIds: string[];
  approvedExpertIds: string[];
  status: RecipientStatus;
  sentAt: string | null;
  error: string | null;
};

export type ChristmasCampaignData = {
  recipients: CampaignRecipientView[];
  experts: CampaignExpert[];
  unsubscribedCount: number;
};

/** Every past client's meetings and pack purchases (optionally one expert's). */
export async function loadClientTouches(expertId?: string): Promise<ClientTouch[]> {
  const now = new Date();
  const [meetings, packs] = await Promise.all([
    db
      .select({
        email: MeetingTable.guestEmail,
        name: MeetingTable.guestName,
        expertId: MeetingTable.clerkUserId,
        at: MeetingTable.startTime,
        locale: MeetingTable.locale,
        metadataLocale: sql<string | null>`${MeetingTable.stripeMetadata}->>'locale'`,
        timezone: MeetingTable.timezone,
      })
      .from(MeetingTable)
      .innerJoin(EventTable, eq(EventTable.id, MeetingTable.eventId))
      .where(
        and(
          lt(MeetingTable.startTime, now),
          isNull(MeetingTable.cancelledAt),
          // Sessions that happened: paid, or free (a free event, booked
          // without a payment, keeps the default 'pending' status — as
          // sessionPayment in server/clients.ts). Not refunded, failed or
          // never paid (e.g. an expired Multibanco reference).
          or(
            eq(MeetingTable.stripePaymentStatus, 'succeeded'),
            and(
              isNull(MeetingTable.stripePaymentIntentId),
              or(
                isNull(MeetingTable.stripePaymentStatus),
                eq(MeetingTable.stripePaymentStatus, 'pending'),
              ),
              eq(EventTable.price, 0),
            ),
          ),
          expertId ? eq(MeetingTable.clerkUserId, expertId) : undefined,
        ),
      ),
    db
      .select({
        email: PackPurchaseTable.buyerEmail,
        name: PackPurchaseTable.buyerName,
        expertId: PackPurchaseTable.expertClerkUserId,
        at: PackPurchaseTable.createdAt,
        locale: PackPurchaseTable.locale,
      })
      .from(PackPurchaseTable)
      .where(
        and(
          // Refunded packs are marked cancelled (no 'refunded' status).
          ne(PackPurchaseTable.status, 'cancelled'),
          expertId ? eq(PackPurchaseTable.expertClerkUserId, expertId) : undefined,
        ),
      ),
  ]);
  return [...meetings, ...packs.map((pack) => ({ ...pack, metadataLocale: null, timezone: null }))];
}

/**
 * Addresses of experts and admins (they're colleagues, not clients): users
 * with an expert profile (our users table and all their Clerk addresses),
 * and every Clerk user whose role is expert or admin.
 */
export async function loadStaffEmails(): Promise<Set<string>> {
  return new Set(await loadStaffEmailsCached());
}

/**
 * Listing every Clerk user is slow and rate-limited, and experts load their
 * dashboard often: cache the list for an hour (staff rarely change).
 */
const loadStaffEmailsCached = unstable_cache(
  async () => [...(await loadStaffEmailsUncached())],
  ['campaign-staff-emails'],
  { revalidate: 3600 },
);

async function loadStaffEmailsUncached(): Promise<Set<string>> {
  const staff = new Set<string>();
  const add = (email: string | null | undefined) => {
    const normalized = normalizeEmail(email);
    if (normalized) staff.add(normalized);
  };

  const profileUsers = await db
    .select({ clerkUserId: ProfileTable.clerkUserId, email: UserTable.email })
    .from(ProfileTable)
    .leftJoin(UserTable, eq(UserTable.clerkUserId, ProfileTable.clerkUserId));
  const profileIds = new Set(profileUsers.map((row) => row.clerkUserId));
  for (const row of profileUsers) add(row.email);

  // Roles live in Clerk's public metadata, so list the users there.
  const clerk = await clerkClient();
  const PAGE = 500;
  for (let offset = 0; ; offset += PAGE) {
    const page = await clerk.users.getUserList({ limit: PAGE, offset });
    for (const user of page.data) {
      const role = user.publicMetadata?.role;
      if (profileIds.has(user.id) || isAdminRole(role) || isExpertRole(role)) {
        for (const address of user.emailAddresses) add(address.emailAddress);
      }
    }
    if (page.data.length < PAGE) break;
  }
  return staff;
}

async function loadUnsubscribed(): Promise<Set<string>> {
  const rows = await db.select({ email: EmailUnsubscribeTable.email }).from(EmailUnsubscribeTable);
  return new Set(rows.map((row) => row.email.toLowerCase()));
}

async function loadRecipientRows() {
  const rows = await db
    .select()
    .from(CampaignRecipientTable)
    .where(eq(CampaignRecipientTable.campaign, CAMPAIGN));
  return new Map(rows.map((row) => [row.email, row]));
}

async function loadNotes(): Promise<Map<string, CampaignNote>> {
  const rows = await db
    .select()
    .from(CampaignExpertNoteTable)
    .where(eq(CampaignExpertNoteTable.campaign, CAMPAIGN));
  return new Map(rows.map((row) => [row.expertClerkUserId, row]));
}

/** Name, first name, photo and public pages of each expert. */
async function loadExpertInfo(ids: string[]) {
  const baseUrl = ENV_HELPERS.getBaseUrl();
  const [profiles, users] = await Promise.all([
    ids.length
      ? db
          .select({
            clerkUserId: ProfileTable.clerkUserId,
            firstName: ProfileTable.firstName,
            lastName: ProfileTable.lastName,
            profilePicture: ProfileTable.profilePicture,
          })
          .from(ProfileTable)
          .where(inArray(ProfileTable.clerkUserId, ids))
      : [],
    getCachedUsersByIds(ids),
  ]);
  const profileById = new Map(profiles.map((profile) => [profile.clerkUserId, profile]));
  const userById = new Map(users.map((user) => [user.id, user]));

  return new Map(
    ids.map((id) => {
      const profile = profileById.get(id);
      const user = userById.get(id);
      const first = (profile?.firstName ?? user?.firstName ?? '').trim();
      const last = (profile?.lastName ?? user?.lastName ?? '').trim();
      const name = [first, last].filter(Boolean).join(' ') || 'Eleva Care';
      const username = user?.username ?? null;
      return [
        id,
        {
          clerkUserId: id,
          name,
          firstName: first.split(/\s+/)[0] || name,
          username,
          photoUrl:
            absoluteHttpsUrl(profile?.profilePicture, baseUrl) ??
            absoluteHttpsUrl(user?.imageUrl, baseUrl),
          profileUrls: {
            pt: expertProfileUrl(username, 'pt', baseUrl),
            en: expertProfileUrl(username, 'en', baseUrl),
          },
        },
      ] as const;
    }),
  );
}

/** Everything the admin page shows: every recipient and expert, with statuses. */
export async function loadChristmasCampaign(): Promise<ChristmasCampaignData> {
  const [touches, staffEmails, unsubscribed, rows, notes] = await Promise.all([
    loadClientTouches(),
    loadStaffEmails(),
    loadUnsubscribed(),
    loadRecipientRows(),
    loadNotes(),
  ]);
  const { recipients: grouped, unsubscribedCount } = groupClientTouches(touches, {
    staffEmails,
    unsubscribed,
  });

  const recipients: CampaignRecipientView[] = grouped.map((recipient) => {
    const row = rows.get(recipient.email);
    const override = row?.localeOverride ?? null;
    const approvedExpertIds = recipient.expertIds.filter(
      (id) => notes.get(id)?.status === 'approved',
    );
    return {
      email: recipient.email,
      firstName: recipient.firstName,
      language: override ?? recipient.detectedLanguage,
      detectedLanguage: recipient.detectedLanguage,
      languageOverride: override,
      expertIds: recipient.expertIds,
      approvedExpertIds,
      status: recipientStatus(
        row,
        approvedExpertIds.length,
        // A client of several experts waits until each has approved or
        // declined (an expert without a note row isn't taking part).
        recipient.expertIds.filter((id) => notes.get(id)?.status === 'draft').length,
      ),
      sentAt: row?.sentAt?.toISOString() ?? null,
      error: row?.error ?? null,
    };
  });

  const expertIds = [
    ...new Set([...recipients.flatMap((recipient) => recipient.expertIds), ...notes.keys()]),
  ];
  const info = await loadExpertInfo(expertIds);
  const experts: CampaignExpert[] = expertIds
    .map((id) => ({
      ...info.get(id)!,
      clientCount: recipients.filter(
        (recipient) => recipient.status !== 'excluded' && recipient.expertIds.includes(id),
      ).length,
      note: notes.get(id) ?? null,
    }))
    .sort((a, b) => b.clientCount - a.clientCount || a.name.localeCompare(b.name));

  return { recipients, experts, unsubscribedCount };
}

/**
 * The expert's card on the dashboard: their note, how many clients will get
 * it and how many haven't yet. Null when they have no note in this campaign.
 */
export async function getExpertChristmasNote(expertId: string): Promise<{
  note: CampaignNote;
  clientCount: number;
  pendingCount: number;
} | null> {
  const note = await db.query.CampaignExpertNoteTable.findFirst({
    where: and(
      eq(CampaignExpertNoteTable.campaign, CAMPAIGN),
      eq(CampaignExpertNoteTable.expertClerkUserId, expertId),
    ),
  });
  if (!note) return null;
  const [touches, staffEmails, unsubscribed, rows] = await Promise.all([
    loadClientTouches(expertId),
    loadStaffEmails(),
    loadUnsubscribed(),
    loadRecipientRows(),
  ]);
  const { recipients } = groupClientTouches(touches, { staffEmails, unsubscribed });
  const included = recipients.filter((recipient) => !rows.get(recipient.email)?.excluded);
  return {
    note,
    clientCount: included.length,
    pendingCount: included.filter((recipient) => rows.get(recipient.email)?.sendStatus !== 'sent')
      .length,
  };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

type ExpertForEmail = Pick<CampaignExpert, 'name' | 'firstName' | 'photoUrl' | 'profileUrls'> & {
  note: Pick<CampaignNote, 'notePt' | 'noteEn'> | null;
};

/** The note in that language, or the default note when the expert's is empty. */
export function noteText(
  note: Pick<CampaignNote, 'notePt' | 'noteEn'> | null,
  locale: CampaignLocale,
): string {
  const text = (locale === 'pt' ? note?.notePt : note?.noteEn)?.trim();
  return text || CHRISTMAS_2026.defaultNotes[locale];
}

export function buildChristmasEmailProps({
  locale,
  clientFirstName,
  experts,
  unsubscribeUrl,
}: {
  locale: CampaignLocale;
  clientFirstName: string | null;
  experts: ExpertForEmail[];
  unsubscribeUrl: string;
}): ChristmasEmailProps {
  return {
    locale,
    clientFirstName,
    unsubscribeUrl,
    experts: experts.map((expert) => ({
      name: expert.name,
      firstName: expert.firstName,
      photoUrl: expert.photoUrl,
      profileUrl: expert.profileUrls[locale],
      note: noteText(expert.note, locale),
    })),
  };
}

function bookingsFrom(): string {
  const from = process.env.RESEND_EMAIL_BOOKINGS_FROM;
  if (!from) throw new Error('RESEND_EMAIL_BOOKINGS_FROM is not set');
  return from;
}

/** Exactly what one recipient gets: sender, subject, HTML and text. */
export async function renderRecipientEmail(
  recipient: CampaignRecipientView,
  expertsById: Map<string, CampaignExpert>,
  { unsubscribeEmail = recipient.email }: { unsubscribeEmail?: string } = {},
) {
  const experts = recipient.approvedExpertIds
    .map((id) => expertsById.get(id))
    .filter((expert): expert is CampaignExpert => Boolean(expert));
  const unsubscribeUrl = buildUnsubscribeUrl(unsubscribeEmail, { locale: recipient.language });
  const rendered = await renderChristmasEmail(
    buildChristmasEmailProps({
      locale: recipient.language,
      clientFirstName: recipient.firstName,
      experts,
      unsubscribeUrl,
    }),
  );
  const from = process.env.RESEND_EMAIL_BOOKINGS_FROM
    ? christmasFromAddress(
        experts.map((expert) => expert.name),
        process.env.RESEND_EMAIL_BOOKINGS_FROM,
      )
    : null;
  return { ...rendered, from, unsubscribeUrl };
}

/** The expert's own preview: their note as a client called Ana / Anna would get it. */
export async function renderExpertPreview(
  expertId: string,
  locale: CampaignLocale,
  note: { notePt: string; noteEn: string },
) {
  const info = (await loadExpertInfo([expertId])).get(expertId)!;
  return renderChristmasEmail(
    buildChristmasEmailProps({
      locale,
      clientFirstName: locale === 'pt' ? 'Ana' : 'Anna',
      experts: [{ ...info, note }],
      unsubscribeUrl: `${ENV_HELPERS.getBaseUrl()}/api/unsubscribe?l=${locale}`,
    }),
  );
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** Resend's default limit is 2 requests per second. */
const SEND_INTERVAL_MS = 550;
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000];
const RETRYABLE = new Set([
  'rate_limit_exceeded',
  'concurrent_idempotent_requests',
  'application_error',
  'internal_server_error',
]);
/** Resend already accepted an email with this key (content changed since). */
const ALREADY_SENT = 'invalid_idempotent_request';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function createThrottle(intervalMs: number) {
  let last = 0;
  return async () => {
    const wait = last + intervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
  };
}

/** Sends with retries on rate limits and Resend hiccups (each attempt throttled). */
async function sendThrottled(
  throttle: () => Promise<void>,
  params: Parameters<typeof sendEmail>[0],
) {
  for (let attempt = 0; ; attempt += 1) {
    await throttle();
    const result = await sendEmail(params);
    if (result.success || !result.errorName || !RETRYABLE.has(result.errorName)) return result;
    if (attempt >= RETRY_DELAYS_MS.length) return result;
    await sleep(RETRY_DELAYS_MS[attempt]);
  }
}

/**
 * Takes a recipient for sending: creates or updates their row to `sending`
 * only when it's new, failed, or stuck in `sending` from a run that died
 * (10+ minutes ago). False when another run has it, it was sent, or it's
 * excluded.
 */
async function claimRecipient(email: string): Promise<boolean> {
  const claimed = await db
    .insert(CampaignRecipientTable)
    .values({ campaign: CAMPAIGN, email, sendStatus: 'sending' })
    .onConflictDoUpdate({
      target: [CampaignRecipientTable.campaign, CampaignRecipientTable.email],
      set: { sendStatus: 'sending', error: null, updatedAt: new Date() },
      setWhere: sql`campaign_recipients.excluded = false AND (
        campaign_recipients.send_status IS NULL
        OR campaign_recipients.send_status = 'failed'
        OR (campaign_recipients.send_status = 'sending'
            AND campaign_recipients.updated_at < now() - interval '10 minutes')
      )`,
    })
    .returning({ id: CampaignRecipientTable.id });
  return claimed.length > 0;
}

async function markRecipient(
  email: string,
  values: Partial<typeof CampaignRecipientTable.$inferInsert>,
) {
  await db
    .update(CampaignRecipientTable)
    .set({ ...values, updatedAt: new Date() })
    .where(
      and(eq(CampaignRecipientTable.campaign, CAMPAIGN), eq(CampaignRecipientTable.email, email)),
    );
}

export type SendSummary = { sent: number; failed: number; skipped: number };

/**
 * Sends every `ready` recipient their email. Safe to run again (and while
 * another run is going): each address is claimed before sending, and Resend
 * sends a given idempotency key once. Stops before `deadline` (the rest are
 * counted as skipped; run it again to continue).
 */
export async function sendChristmasCampaign({
  deadline,
}: {
  deadline: number;
}): Promise<SendSummary> {
  const from = bookingsFrom();
  const data = await loadChristmasCampaign();
  const expertsById = new Map(data.experts.map((expert) => [expert.clerkUserId, expert]));
  const noteStatus = new Map(
    data.experts.map((expert) => [expert.clerkUserId, expert.note?.status ?? null]),
  );
  // 'failed' and 'sending' too: claimRecipient retries failed rows and takes
  // over rows stuck in 'sending' by a run that died (10+ minutes ago).
  const ready = data.recipients.filter(
    (recipient) =>
      (recipient.status === 'ready' ||
        recipient.status === 'failed' ||
        recipient.status === 'sending') &&
      recipient.approvedExpertIds.length > 0 &&
      recipient.expertIds.every((id) => noteStatus.get(id) !== 'draft'),
  );
  const throttle = createThrottle(SEND_INTERVAL_MS);
  const summary: SendSummary = { sent: 0, failed: 0, skipped: 0 };

  for (const [index, recipient] of ready.entries()) {
    if (Date.now() > deadline) {
      summary.skipped += ready.length - index;
      break;
    }
    if (!(await claimRecipient(recipient.email))) {
      summary.skipped += 1;
      continue;
    }

    try {
      const email = await renderRecipientEmail(recipient, expertsById);
      const experts = recipient.approvedExpertIds
        .map((id) => expertsById.get(id)?.name)
        .filter((name): name is string => Boolean(name));
      const result = await sendThrottled(throttle, {
        from: christmasFromAddress(experts, from),
        to: recipient.email,
        replyTo: CHRISTMAS_2026.replyTo,
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: listUnsubscribeHeaders(email.unsubscribeUrl),
        // Hashed: Resend caps keys at 256 characters.
        idempotencyKey: `${CAMPAIGN}:${createHash('sha256').update(recipient.email).digest('hex')}`,
      });

      if (result.success || result.errorName === ALREADY_SENT) {
        await markRecipient(recipient.email, {
          sendStatus: 'sent',
          resendId: result.messageId ?? null,
          sentAt: new Date(),
          error: result.success ? null : 'Already sent earlier (same idempotency key)',
        });
        summary.sent += 1;
      } else {
        await markRecipient(recipient.email, {
          sendStatus: 'failed',
          error: result.error ?? 'Unknown error',
        });
        summary.failed += 1;
      }
    } catch (error) {
      console.error(`[campaign] ${CAMPAIGN}: sending to a recipient failed`, error);
      summary.failed += 1;
      // Never let one recipient stop the run; a row left in 'sending' is
      // taken over by a later run after 10 minutes.
      await markRecipient(recipient.email, {
        sendStatus: 'failed',
        error: error instanceof Error ? error.message : String(error),
      }).catch((markError) =>
        console.error(`[campaign] ${CAMPAIGN}: marking a recipient failed failed`, markError),
      );
    }
  }

  console.log(`[campaign] ${CAMPAIGN} send run`, summary);
  return summary;
}

/**
 * Sends one recipient's email to someone else (an admin checking it), with
 * "[TEST]" in the subject. Nothing is recorded, and the unsubscribe link is
 * the tester's own, so clicking it can't unsubscribe the client.
 */
export async function sendChristmasTest({
  recipientEmail,
  to,
}: {
  recipientEmail?: string;
  to: string;
}): Promise<{ ok: true; recipientEmail: string } | { ok: false; error: string }> {
  const from = bookingsFrom();
  const data = await loadChristmasCampaign();
  const recipient = recipientEmail
    ? data.recipients.find((item) => item.email === recipientEmail.toLowerCase())
    : data.recipients.find((item) => item.status === 'ready');
  if (!recipient) return { ok: false, error: 'noRecipient' };
  if (recipient.approvedExpertIds.length === 0) return { ok: false, error: 'noApprovedNotes' };

  const expertsById = new Map(data.experts.map((expert) => [expert.clerkUserId, expert]));
  const email = await renderRecipientEmail(recipient, expertsById, { unsubscribeEmail: to });
  const experts = recipient.approvedExpertIds
    .map((id) => expertsById.get(id)?.name)
    .filter((name): name is string => Boolean(name));
  const result = await sendEmail({
    from: christmasFromAddress(experts, from),
    to,
    replyTo: CHRISTMAS_2026.replyTo,
    subject: `[TEST] ${email.subject}`,
    html: email.html,
    text: email.text,
    headers: listUnsubscribeHeaders(email.unsubscribeUrl),
  });
  return result.success
    ? { ok: true, recipientEmail: recipient.email }
    : { ok: false, error: result.error ?? 'failed' };
}
