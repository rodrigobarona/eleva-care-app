'use server';

import { getAuthorizedExpertId, isAdmin } from '@/lib/auth/roles.server';
import { ToconlineError, type ToconlineErrorKind } from '@/lib/integrations/toconline/config';
import { billingProfileSchema, type BillingProfileStatus } from '@/lib/invoicing/billing-profile';
import {
  confirmBillingProfile,
  type ConfirmOutcome,
  saveBillingProfile,
} from '@/server/invoicing/billing-profiles';
import { runFeeInvoiceImport } from '@/server/invoicing/import';
import { auth } from '@clerk/nextjs/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

/**
 * Service-fee invoices: experts save their own invoice details (Account →
 * Billing); admins confirm them and read invoices from TOConline (Admin →
 * Invoices).
 */

export type SaveBillingProfileResult =
  | { ok: true; status: BillingProfileStatus }
  | { ok: false; error: 'notAuthorized' | 'invalid' | 'failed' };

/** Saves the signed-in expert's invoice details. */
export async function saveOwnBillingProfile(input: unknown): Promise<SaveBillingProfileResult> {
  const expertId = await getAuthorizedExpertId();
  if (!expertId) return { ok: false, error: 'notAuthorized' };
  const parsed = billingProfileSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };

  try {
    const profile = await saveBillingProfile(expertId, parsed.data);
    revalidatePath('/account/billing');
    return { ok: true, status: profile.status };
  } catch (error) {
    console.error('[invoicing] Saving invoice details failed', error);
    return { ok: false, error: 'failed' };
  }
}

/** The admin's id; null for anyone else (actions can be called from any page). */
async function getAdminId(): Promise<string | null> {
  const { userId } = await auth();
  if (!userId || !(await isAdmin())) return null;
  return userId;
}

const confirmSchema = z.object({
  clerkUserId: z.string().min(1).max(64),
  /** When the admin's page loaded the details (ISO). */
  seenAt: z.string().datetime(),
});

export type ConfirmBillingProfileResult =
  | { ok: true }
  | {
      ok: false;
      error: 'notAuthorized' | 'invalid' | 'failed' | Exclude<ConfirmOutcome, 'confirmed'>;
    };

/** Marks an expert's invoice details as checked. */
export async function adminConfirmBillingProfile(
  input: z.infer<typeof confirmSchema>,
): Promise<ConfirmBillingProfileResult> {
  const adminId = await getAdminId();
  if (!adminId) return { ok: false, error: 'notAuthorized' };
  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };

  try {
    const outcome = await confirmBillingProfile(
      parsed.data.clerkUserId,
      adminId,
      new Date(parsed.data.seenAt),
    );
    revalidatePath('/admin/invoices');
    return outcome === 'confirmed' ? { ok: true } : { ok: false, error: outcome };
  } catch (error) {
    console.error('[invoicing] Confirming invoice details failed', error);
    return { ok: false, error: 'failed' };
  }
}

export type SyncFeeInvoicesResult =
  | { ok: true; found: number; added: number; unlinked: number; profilesAdded: number }
  | { ok: false; error: 'notAuthorized' | 'failed' | ToconlineErrorKind };

/**
 * Reads the fee invoices from TOConline again and stores the new ones (for
 * invoices issued outside the app). Read-only towards TOConline.
 */
export async function adminSyncFeeInvoices(): Promise<SyncFeeInvoicesResult> {
  if (!(await getAdminId())) return { ok: false, error: 'notAuthorized' };

  try {
    const result = await runFeeInvoiceImport({ apply: true });
    revalidatePath('/admin/invoices');
    return {
      ok: true,
      found: result.found,
      added: result.added,
      unlinked: result.unlinked.length,
      profilesAdded: result.profilesAdded,
    };
  } catch (error) {
    if (error instanceof ToconlineError) return { ok: false, error: error.kind };
    console.error('[invoicing] Reading invoices from TOConline failed', error);
    return { ok: false, error: 'failed' };
  }
}
