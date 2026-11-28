'use client';

import { Link } from '@/lib/i18n/navigation';
import { UserButton, useUser } from '@clerk/nextjs';
import { LayoutDashboard, LogIn } from 'lucide-react';
import { useTranslations } from 'next-intl';
import NextLink from 'next/link';

// The private app is not locale-prefixed, so the dashboard uses a plain link.
const DASHBOARD_URL = '/dashboard';

interface HeaderAuthProps {
  /** True while the header sits transparent over the dark home hero. */
  onDark: boolean;
}

/**
 * Login / account status for the public header.
 *
 * - Signed out: "Sign in" pill.
 * - Signed in: "Dashboard" pill (sm+) and the Clerk avatar menu, which also has
 *   a Dashboard link and sign-out.
 * - While Clerk loads: a placeholder sized like the signed-out pill so the nav
 *   does not shift.
 */
export function HeaderAuth({ onDark }: HeaderAuthProps) {
  const { isLoaded, isSignedIn } = useUser();
  const t = useTranslations('Header');

  const pillClass = `inline-flex items-center gap-1.5 rounded-full border p-2 text-sm sm:px-4 sm:py-1.5 font-medium transition-colors ${
    onDark
      ? 'border-white/40 text-white hover:bg-white/15'
      : 'border-eleva-neutral-900/15 text-foreground hover:bg-eleva-neutral-900/5'
  }`;

  if (!isLoaded) {
    return (
      <div
        className={`h-[34px] w-[34px] rounded-full border sm:w-24 ${
          onDark ? 'border-white/40' : 'border-eleva-neutral-900/15'
        }`}
        aria-hidden="true"
      />
    );
  }

  if (!isSignedIn) {
    return (
      // Locale-aware: /pt visitors go to /pt/sign-in.
      <Link href="/sign-in" className={pillClass} aria-label={t('signIn')}>
        <LogIn className="size-4" aria-hidden="true" />
        <span className="hidden sm:inline">{t('signIn')}</span>
      </Link>
    );
  }

  return (
    <div className="flex items-center gap-3">
      <NextLink href={DASHBOARD_URL} className={`${pillClass} hidden sm:inline-flex`}>
        <LayoutDashboard className="size-4" aria-hidden="true" />
        {t('dashboard')}
      </NextLink>
      <UserButton
        appearance={{
          elements: {
            avatarBox: `size-8 ring-2 ${onDark ? 'ring-white/60' : 'ring-eleva-neutral-900/10'}`,
          },
        }}
      >
        <UserButton.MenuItems>
          <UserButton.Link
            label={t('dashboard')}
            labelIcon={<LayoutDashboard className="size-4" />}
            href={DASHBOARD_URL}
          />
        </UserButton.MenuItems>
      </UserButton>
    </div>
  );
}
