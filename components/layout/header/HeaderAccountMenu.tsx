'use client';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useClerk, useUser } from '@clerk/nextjs';
import { LayoutDashboard, LogOut, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import NextLink from 'next/link';

// The private app is not locale-prefixed, so these use plain links.
export const DASHBOARD_URL = '/dashboard';
export const ACCOUNT_URL = '/account';

/** Name, email and initials of the signed-in user, for the account menus. */
export function useAccountIdentity() {
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  const displayName = user?.fullName || user?.username || email || '';
  const initials =
    [user?.firstName, user?.lastName]
      .filter(Boolean)
      .map((name) => name![0])
      .join('')
      .toUpperCase() ||
    displayName.charAt(0).toUpperCase() ||
    '?';
  return { imageUrl: user?.imageUrl, email, displayName, initials };
}

/** Avatar, name and email at the top of an account menu. */
export function AccountMenuLabel() {
  const { imageUrl, email, displayName, initials } = useAccountIdentity();
  return (
    <DropdownMenuLabel className="flex items-center gap-3 font-normal">
      <Avatar className="size-8">
        <AvatarImage src={imageUrl} alt="" />
        <AvatarFallback className="text-xs">{initials}</AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{displayName}</p>
        {email && email !== displayName && (
          <p className="truncate text-xs text-muted-foreground">{email}</p>
        )}
      </div>
    </DropdownMenuLabel>
  );
}

/**
 * Dashboard, Account settings and Sign out: the same on desktop and phones,
 * and the same pages as the app's own user menu.
 */
export function AccountMenuItems() {
  const { signOut } = useClerk();
  const t = useTranslations('Header');
  return (
    <>
      <DropdownMenuItem asChild>
        <NextLink href={DASHBOARD_URL}>
          <LayoutDashboard className="size-4" aria-hidden="true" />
          {t('dashboard')}
        </NextLink>
      </DropdownMenuItem>
      <DropdownMenuItem asChild>
        <NextLink href={ACCOUNT_URL}>
          <UserRound className="size-4" aria-hidden="true" />
          {t('account')}
        </NextLink>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {/* Stay on the same (localized, public) page after signing out. */}
      <DropdownMenuItem onSelect={() => signOut({ redirectUrl: window.location.pathname })}>
        <LogOut className="size-4" aria-hidden="true" />
        {t('signOut')}
      </DropdownMenuItem>
    </>
  );
}

/** The avatar menu in the public header (sm and up). */
export function HeaderUserMenu({ onDark }: { onDark: boolean }) {
  const t = useTranslations('Header');
  const { imageUrl, initials } = useAccountIdentity();
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label={t('accountMenu')}
        className={`rounded-full ring-2 transition-shadow focus-visible:outline-none focus-visible:ring-4 ${
          onDark ? 'ring-white/60' : 'ring-eleva-neutral-900/10'
        }`}
      >
        <Avatar className="size-8">
          <AvatarImage src={imageUrl} alt="" />
          <AvatarFallback className="text-xs">{initials}</AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-60">
        <AccountMenuLabel />
        <DropdownMenuSeparator />
        <AccountMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
