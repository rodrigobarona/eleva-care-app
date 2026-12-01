import { isExpertRole } from '@/lib/auth/roles';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { auth } from '@clerk/nextjs/server';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getPrivateLocale();
  const t = await getTranslations({ locale, namespace: 'app.setup' });
  return {
    title: `${t('metaTitle')} - Eleva Care`,
    description: t('metaDescription'),
  };
}

export default async function SetupLayout({ children }: { children: React.ReactNode }) {
  const { userId } = await auth();
  if (!userId) {
    return redirect('/sign-in');
  }

  // Redis-cached, and shared with the page (same request)
  const user = await getCachedUserById(userId);
  if (!user) return redirect('/sign-in');

  // Only allow experts to access this page
  if (!isExpertRole(user.publicMetadata?.role)) {
    return redirect('/');
  }

  return children;
}
