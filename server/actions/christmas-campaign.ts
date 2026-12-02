'use server';

import { db } from '@/drizzle/db';
import { CampaignExpertNoteTable, CampaignRecipientTable } from '@/drizzle/schema';
import { getAuthorizedExpertId, isAdmin } from '@/lib/auth/roles.server';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import {
  CHRISTMAS_2026,
  CHRISTMAS_NOTE_MAX_LENGTH,
  isChristmasCampaignOpen,
} from '@/lib/campaigns/christmas-2026';
import {
  loadChristmasCampaign,
  renderExpertPreview,
  renderRecipientEmail,
  sendChristmasCampaign,
  sendChristmasTest,
  type SendSummary,
} from '@/server/campaigns/christmas-2026';
import { auth } from '@clerk/nextjs/server';
import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

/**
 * Christmas 2026 campaign: experts approve (or edit, or decline) their note
 * from the dashboard; admins do it on their behalf and send the campaign from
 * /admin/campaigns.
 */

const CAMPAIGN = CHRISTMAS_2026.id;

type ActionError = 'notAuthorized' | 'notFound' | 'closed' | 'invalid' | 'notesRequired' | 'failed';
export type CampaignActionResult = { ok: true } | { ok: false; error: ActionError };

const noteText = z.string().trim().max(CHRISTMAS_NOTE_MAX_LENGTH);
const notesSchema = z.object({ notePt: noteText, noteEn: noteText });
const localeSchema = z.enum(['pt', 'en']);

/** The values to store for a status change (approving needs both notes). */
function statusValues(
  intent: 'draft' | 'approve' | 'decline',
  notes: { notePt: string; noteEn: string } | null,
  actorId: string,
) {
  if (intent === 'approve') {
    if (!notes?.notePt || !notes.noteEn) return null;
    return { status: 'approved' as const, approvedAt: new Date(), approvedBy: actorId };
  }
  return {
    status: intent === 'decline' ? ('declined' as const) : ('draft' as const),
    approvedAt: null,
    approvedBy: null,
  };
}

// ---------------------------------------------------------------------------
// Expert (dashboard)
// ---------------------------------------------------------------------------

const expertSaveSchema = notesSchema.extend({ intent: z.enum(['draft', 'approve']) });

/** Saves the expert's note as a draft, or saves and approves it. */
export async function saveChristmasNote(
  input: z.infer<typeof expertSaveSchema>,
): Promise<CampaignActionResult> {
  const expertId = await getAuthorizedExpertId();
  if (!expertId) return { ok: false, error: 'notAuthorized' };
  if (!isChristmasCampaignOpen()) return { ok: false, error: 'closed' };
  const parsed = expertSaveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  const { intent, notePt, noteEn } = parsed.data;

  const status = statusValues(intent, { notePt, noteEn }, expertId);
  if (!status) return { ok: false, error: 'notesRequired' };

  const updated = await db
    .update(CampaignExpertNoteTable)
    .set({ notePt, noteEn, ...status, updatedAt: new Date() })
    .where(
      and(
        eq(CampaignExpertNoteTable.campaign, CAMPAIGN),
        eq(CampaignExpertNoteTable.expertClerkUserId, expertId),
      ),
    )
    .returning({ id: CampaignExpertNoteTable.id });
  if (updated.length === 0) return { ok: false, error: 'notFound' };
  revalidatePath('/dashboard');
  return { ok: true };
}

/** "Don't send to my clients" (declined), or undo it (back to draft). */
export async function setChristmasNoteDeclined(declined: boolean): Promise<CampaignActionResult> {
  const expertId = await getAuthorizedExpertId();
  if (!expertId) return { ok: false, error: 'notAuthorized' };
  if (!isChristmasCampaignOpen()) return { ok: false, error: 'closed' };
  if (typeof declined !== 'boolean') return { ok: false, error: 'invalid' };

  const updated = await db
    .update(CampaignExpertNoteTable)
    .set({
      ...statusValues(declined ? 'decline' : 'draft', null, expertId)!,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(CampaignExpertNoteTable.campaign, CAMPAIGN),
        eq(CampaignExpertNoteTable.expertClerkUserId, expertId),
      ),
    )
    .returning({ id: CampaignExpertNoteTable.id });
  if (updated.length === 0) return { ok: false, error: 'notFound' };
  revalidatePath('/dashboard');
  return { ok: true };
}

const expertPreviewSchema = notesSchema.extend({ locale: localeSchema });

/** The email with the expert's (unsaved) note, as a client called Ana / Anna would get it. */
export async function previewChristmasNote(
  input: z.infer<typeof expertPreviewSchema>,
): Promise<{ ok: true; html: string; subject: string } | { ok: false; error: ActionError }> {
  const expertId = await getAuthorizedExpertId();
  if (!expertId) return { ok: false, error: 'notAuthorized' };
  const parsed = expertPreviewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  try {
    const { html, subject } = await renderExpertPreview(expertId, parsed.data.locale, parsed.data);
    return { ok: true, html, subject };
  } catch (error) {
    console.error('[christmas] Expert preview failed', error);
    return { ok: false, error: 'failed' };
  }
}

// ---------------------------------------------------------------------------
// Admin (/admin/campaigns)
// ---------------------------------------------------------------------------

/** The admin's id; null for anyone else (actions can be called from any page). */
async function getAdminId(): Promise<string | null> {
  const { userId } = await auth();
  if (!userId || !(await isAdmin())) return null;
  return userId;
}

const adminNoteSchema = notesSchema.extend({
  expertClerkUserId: z.string().min(1).max(64),
  intent: z.enum(['draft', 'approve', 'decline']),
});

/**
 * Saves an expert's note and sets its status: `approve` records the admin as
 * the approver (after confirming with the expert), `decline` marks it as not
 * to be sent, `draft` saves it (or resets it to draft). Creates the note when
 * the expert has none yet.
 */
export async function adminSaveChristmasNote(
  input: z.infer<typeof adminNoteSchema>,
): Promise<CampaignActionResult> {
  const adminId = await getAdminId();
  if (!adminId) return { ok: false, error: 'notAuthorized' };
  const parsed = adminNoteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  const { expertClerkUserId, intent, notePt, noteEn } = parsed.data;

  const status = statusValues(intent, { notePt, noteEn }, adminId);
  if (!status) return { ok: false, error: 'notesRequired' };

  await db
    .insert(CampaignExpertNoteTable)
    .values({ campaign: CAMPAIGN, expertClerkUserId, notePt, noteEn, ...status })
    .onConflictDoUpdate({
      target: [CampaignExpertNoteTable.campaign, CampaignExpertNoteTable.expertClerkUserId],
      set: { notePt, noteEn, ...status, updatedAt: new Date() },
    });
  revalidatePath('/admin/campaigns');
  revalidatePath('/dashboard');
  return { ok: true };
}

const recipientSchema = z.object({ email: z.string().trim().toLowerCase().email() });

async function upsertRecipient(
  email: string,
  values: { localeOverride?: 'pt' | 'en' | null; excluded?: boolean },
) {
  await db
    .insert(CampaignRecipientTable)
    .values({ campaign: CAMPAIGN, email, ...values })
    .onConflictDoUpdate({
      target: [CampaignRecipientTable.campaign, CampaignRecipientTable.email],
      set: { ...values, updatedAt: new Date() },
    });
}

/** Sets a recipient's language (`null` goes back to the one from their bookings). */
export async function adminSetRecipientLanguage(input: {
  email: string;
  locale: 'pt' | 'en' | null;
}): Promise<CampaignActionResult> {
  if (!(await getAdminId())) return { ok: false, error: 'notAuthorized' };
  const parsed = recipientSchema.extend({ locale: localeSchema.nullable() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  await upsertRecipient(parsed.data.email, { localeOverride: parsed.data.locale });
  revalidatePath('/admin/campaigns');
  return { ok: true };
}

/** Leaves a recipient out of the send (or puts them back). */
export async function adminSetRecipientExcluded(input: {
  email: string;
  excluded: boolean;
}): Promise<CampaignActionResult> {
  if (!(await getAdminId())) return { ok: false, error: 'notAuthorized' };
  const parsed = recipientSchema.extend({ excluded: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  await upsertRecipient(parsed.data.email, { excluded: parsed.data.excluded });
  revalidatePath('/admin/campaigns');
  return { ok: true };
}

/** Exactly what a recipient will receive. */
export async function adminPreviewRecipient(input: {
  email: string;
}): Promise<
  | { ok: true; html: string; subject: string; from: string | null; to: string }
  | { ok: false; error: ActionError | 'noApprovedNotes' }
> {
  if (!(await getAdminId())) return { ok: false, error: 'notAuthorized' };
  const parsed = recipientSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  try {
    const data = await loadChristmasCampaign();
    const recipient = data.recipients.find((item) => item.email === parsed.data.email);
    if (!recipient) return { ok: false, error: 'notFound' };
    if (recipient.approvedExpertIds.length === 0) return { ok: false, error: 'noApprovedNotes' };
    const expertsById = new Map(data.experts.map((expert) => [expert.clerkUserId, expert]));
    const email = await renderRecipientEmail(recipient, expertsById);
    return {
      ok: true,
      html: email.html,
      subject: email.subject,
      from: email.from,
      to: recipient.email,
    };
  } catch (error) {
    console.error('[christmas] Admin preview failed', error);
    return { ok: false, error: 'failed' };
  }
}

/** Sends a recipient's email (default: the first ready one) to the signed-in admin. */
export async function adminSendChristmasTest(input: {
  email?: string;
}): Promise<{ ok: true; to: string; recipientEmail: string } | { ok: false; error: string }> {
  const adminId = await getAdminId();
  if (!adminId) return { ok: false, error: 'notAuthorized' };
  const parsed = z
    .object({ email: z.string().trim().toLowerCase().email().optional() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };

  const admin = await getCachedUserById(adminId);
  const to =
    admin?.emailAddresses.find((address) => address.id === admin.primaryEmailAddressId)
      ?.emailAddress ?? admin?.emailAddresses[0]?.emailAddress;
  if (!to) return { ok: false, error: 'noAdminEmail' };

  try {
    const result = await sendChristmasTest({ recipientEmail: parsed.data.email, to });
    return result.ok ? { ok: true, to, recipientEmail: result.recipientEmail } : result;
  } catch (error) {
    console.error('[christmas] Test send failed', error);
    return { ok: false, error: error instanceof Error ? error.message : 'failed' };
  }
}

/** Sends every ready recipient their email; safe to run again. */
export async function adminSendChristmasCampaign(): Promise<
  { ok: true; summary: SendSummary } | { ok: false; error: string }
> {
  if (!(await getAdminId())) return { ok: false, error: 'notAuthorized' };
  try {
    // The page allows 300 s; stop taking new recipients well before that.
    const summary = await sendChristmasCampaign({ deadline: Date.now() + 270_000 });
    revalidatePath('/admin/campaigns');
    revalidatePath('/dashboard');
    return { ok: true, summary };
  } catch (error) {
    console.error('[christmas] Campaign send failed', error);
    return { ok: false, error: error instanceof Error ? error.message : 'failed' };
  }
}
