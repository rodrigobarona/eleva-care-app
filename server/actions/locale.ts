'use server';

import { appLocaleFromContentLocale } from '@/components/features/i18n/languages';
import { db } from '@/drizzle/db';
import { UserTable } from '@/drizzle/schema';
import { invalidateUserCache } from '@/lib/cache/clerk-cache-utils';
import { isContentLocale } from '@/lib/i18n/content';
import { PREFERRED_LOCALE_COOKIE } from '@/lib/i18n/private-locale';
import { auth, clerkClient } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export type SetPreferredLocaleResult =
  | { ok: true }
  | { ok: false; error: 'invalidLocale' | 'notSignedIn' };

/**
 * Sets the signed-in user's language for the expert area (and their emails):
 * saved on the user (`users.locale`) and in the `ELEVA_LOCALE_PREF` cookie,
 * which `getPrivateLocale` reads. The caller refreshes the page.
 *
 * @param locale - en, es, pt (Portugal) or br (Brazil)
 */
export async function setPreferredLocale(locale: string): Promise<SetPreferredLocaleResult> {
  if (!isContentLocale(locale)) return { ok: false, error: 'invalidLocale' };

  const { userId } = await auth();
  if (!userId) return { ok: false, error: 'notSignedIn' };

  try {
    await db.update(UserTable).set({ locale }).where(eq(UserTable.clerkUserId, userId));
    // Also on the account, so a new device opens in this language too.
    const clerk = await clerkClient();
    await clerk.users.updateUserMetadata(userId, { unsafeMetadata: { locale } });
    await invalidateUserCache(userId);
  } catch (error) {
    // The cookie still switches the app; emails use the saved value once a
    // later choice saves it.
    console.error('Failed to save the preferred locale:', error);
  }

  (await cookies()).set(PREFERRED_LOCALE_COOKIE, appLocaleFromContentLocale(locale), {
    maxAge: ONE_YEAR_SECONDS,
    path: '/',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  });

  revalidatePath('/', 'layout');
  return { ok: true };
}
