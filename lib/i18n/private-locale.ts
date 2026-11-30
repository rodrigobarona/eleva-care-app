import { defaultLocale, type Locale, locales } from '@/lib/i18n/routing';
import { cookies } from 'next/headers';
import 'server-only';

/** The private app's locale, from the same ELEVA_LOCALE cookie as its layout. */
export async function getPrivateLocale(): Promise<Locale> {
  const cookieLocale = (await cookies()).get('ELEVA_LOCALE')?.value;
  return locales.includes(cookieLocale as Locale) ? (cookieLocale as Locale) : defaultLocale;
}
