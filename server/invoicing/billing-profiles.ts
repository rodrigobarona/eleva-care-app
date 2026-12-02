import { db } from '@/drizzle/db';
import { ExpertBillingProfileTable, ProfileTable, UserTable } from '@/drizzle/schema';
import {
  type BillingProfileSource,
  type BillingProfileStatus,
  type BillingProfileValues,
  isBillingProfileComplete,
} from '@/lib/invoicing/billing-profile';
import { and, eq, isNotNull, or, sql } from 'drizzle-orm';

/**
 * Experts' invoice details: read and saved by the expert (Account → Billing),
 * confirmed by an admin (Admin → Invoices).
 */

export type BillingProfile = BillingProfileFields & {
  status: BillingProfileStatus;
  source: BillingProfileSource;
  /** False when a field is missing or malformed (e.g. copied from TOConline without an address). */
  complete: boolean;
  confirmedAt: Date | null;
  updatedAt: Date;
};

/** The fields of the form, as stored (the country may be one the form doesn't offer). */
export type BillingProfileFields = Omit<BillingProfileValues, 'country'> & { country: string };

const FIELD_NAMES = [
  'legalName',
  'taxId',
  'addressLine',
  'postcode',
  'city',
  'country',
  'invoiceEmail',
] as const satisfies readonly (keyof BillingProfileFields)[];

type ProfileRow = typeof ExpertBillingProfileTable.$inferSelect;

function fieldsOf(row: BillingProfileFields): BillingProfileFields {
  return {
    legalName: row.legalName,
    taxId: row.taxId,
    addressLine: row.addressLine,
    postcode: row.postcode,
    city: row.city,
    country: row.country,
    invoiceEmail: row.invoiceEmail,
  };
}

function toBillingProfile(row: ProfileRow): BillingProfile {
  const fields = fieldsOf(row);
  return {
    ...fields,
    status: row.status,
    source: row.source,
    complete: isBillingProfileComplete(fields as BillingProfileValues),
    confirmedAt: row.confirmedAt,
    updatedAt: row.updatedAt,
  };
}

export async function getBillingProfile(clerkUserId: string): Promise<BillingProfile | null> {
  const [row] = await db
    .select()
    .from(ExpertBillingProfileTable)
    .where(eq(ExpertBillingProfileTable.clerkUserId, clerkUserId))
    .limit(1);
  return row ? toBillingProfile(row) : null;
}

/**
 * Saves the expert's own details. Any change sends them back to `pending`,
 * so an invoice is never issued to details nobody at Eleva has seen. Saving
 * the same values again changes nothing.
 */
export async function saveBillingProfile(
  clerkUserId: string,
  values: BillingProfileValues,
): Promise<BillingProfile> {
  const [current] = await db
    .select()
    .from(ExpertBillingProfileTable)
    .where(eq(ExpertBillingProfileTable.clerkUserId, clerkUserId))
    .limit(1);

  if (current && FIELD_NAMES.every((name) => current[name] === values[name])) {
    return toBillingProfile(current);
  }

  const pending = { status: 'pending' as const, confirmedAt: null, confirmedBy: null };
  const [saved] = await db
    .insert(ExpertBillingProfileTable)
    .values({ clerkUserId, ...values, ...pending, source: 'expert' })
    .onConflictDoUpdate({
      target: ExpertBillingProfileTable.clerkUserId,
      set: {
        ...values,
        ...pending,
        // From now on these are the expert's own words, wherever they started.
        source: 'expert',
        // A different tax number is a different customer in TOConline.
        ...(current && current.taxId !== values.taxId ? { toconlineCustomerId: null } : {}),
        updatedAt: new Date(),
      },
    })
    .returning();
  return toBillingProfile(saved);
}

export type ConfirmOutcome = 'confirmed' | 'notFound' | 'incomplete' | 'changed';

/**
 * Marks an expert's details as checked by an admin. `seenAt` is when the
 * admin's page loaded them: if the expert saved again since, nothing is
 * confirmed and the admin is asked to look at the new values.
 */
export async function confirmBillingProfile(
  clerkUserId: string,
  adminId: string,
  seenAt: Date,
): Promise<ConfirmOutcome> {
  const profile = await getBillingProfile(clerkUserId);
  if (!profile) return 'notFound';
  if (!profile.complete) return 'incomplete';
  if (profile.updatedAt.getTime() !== seenAt.getTime()) return 'changed';

  const confirmed = await db
    .update(ExpertBillingProfileTable)
    .set({ status: 'confirmed', confirmedAt: new Date(), confirmedBy: adminId })
    .where(
      and(
        eq(ExpertBillingProfileTable.clerkUserId, clerkUserId),
        // The database keeps microseconds, JavaScript milliseconds.
        sql`date_trunc('milliseconds', ${ExpertBillingProfileTable.updatedAt}) = ${profile.updatedAt.toISOString()}::timestamptz`,
      ),
    )
    .returning({ clerkUserId: ExpertBillingProfileTable.clerkUserId });
  return confirmed.length > 0 ? 'confirmed' : 'changed';
}

export type AdminBillingProfile = {
  clerkUserId: string;
  expertName: string;
  expertEmail: string;
  profile: (BillingProfile & { toconlineCustomerId: string | null }) | null;
};

/** Every expert who can be paid, with their invoice details when they have any. */
export async function listBillingProfilesForAdmin(): Promise<AdminBillingProfile[]> {
  const rows = await db
    .select({
      clerkUserId: UserTable.clerkUserId,
      email: UserTable.email,
      userFirstName: UserTable.firstName,
      userLastName: UserTable.lastName,
      profileFirstName: ProfileTable.firstName,
      profileLastName: ProfileTable.lastName,
      billing: ExpertBillingProfileTable,
    })
    .from(UserTable)
    .leftJoin(ProfileTable, eq(ProfileTable.clerkUserId, UserTable.clerkUserId))
    .leftJoin(
      ExpertBillingProfileTable,
      eq(ExpertBillingProfileTable.clerkUserId, UserTable.clerkUserId),
    )
    .where(
      or(
        isNotNull(UserTable.stripeConnectAccountId),
        isNotNull(ExpertBillingProfileTable.clerkUserId),
      ),
    );

  return rows
    .map((row) => ({
      clerkUserId: row.clerkUserId,
      expertName:
        [row.profileFirstName ?? row.userFirstName, row.profileLastName ?? row.userLastName]
          .filter(Boolean)
          .join(' ') || row.email,
      expertEmail: row.email,
      profile: row.billing
        ? {
            ...toBillingProfile(row.billing),
            toconlineCustomerId: row.billing.toconlineCustomerId,
          }
        : null,
    }))
    .sort((left, right) => left.expertName.localeCompare(right.expertName));
}
