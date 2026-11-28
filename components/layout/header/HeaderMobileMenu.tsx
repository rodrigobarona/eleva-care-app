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
import { Link } from '@/lib/i18n/navigation';
import { useClerk, useUser } from '@clerk/nextjs';
import { Info, LayoutDashboard, LogIn, LogOut, Menu, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import NextLink from 'next/link';

import { ACCOUNT_URL, DASHBOARD_URL } from './HeaderAuth';

interface HeaderMobileMenuProps {
  /** True while the header sits transparent over the dark home hero. */
  onDark: boolean;
}

/**
 * Phone-only (< sm) menu for the public header. "Find an Expert" stays visible
 * in the bar; this menu holds "Our Mission" and sign-in, or the account
 * actions (Dashboard, My account, Sign out) when signed in.
 */
export function HeaderMobileMenu({ onDark }: HeaderMobileMenuProps) {
  const { isLoaded, isSignedIn, user } = useUser();
  const { signOut } = useClerk();
  const t = useTranslations('Header');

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

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label={t('menu')}
        className={`inline-flex size-[34px] shrink-0 items-center justify-center rounded-full border transition-colors sm:hidden ${
          onDark
            ? 'border-white/40 text-white hover:bg-white/15'
            : 'border-eleva-neutral-900/15 text-foreground hover:bg-eleva-neutral-900/5'
        }`}
      >
        {isSignedIn && user?.imageUrl ? (
          <Avatar className="size-[30px]">
            <AvatarImage src={user.imageUrl} alt="" />
            <AvatarFallback className="text-xs">{initials}</AvatarFallback>
          </Avatar>
        ) : (
          <Menu className="size-4" aria-hidden="true" />
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" sideOffset={8} className="w-60">
        {isSignedIn && user && (
          <>
            <DropdownMenuLabel className="flex items-center gap-3 font-normal">
              <Avatar className="size-8">
                <AvatarImage src={user.imageUrl} alt="" />
                <AvatarFallback className="text-xs">{initials}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{displayName}</p>
                {email && email !== displayName && (
                  <p className="truncate text-xs text-muted-foreground">{email}</p>
                )}
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}

        <DropdownMenuItem asChild>
          <Link href="/about">
            <Info className="size-4" aria-hidden="true" />
            {t('mission')}
          </Link>
        </DropdownMenuItem>

        {isLoaded && <DropdownMenuSeparator />}

        {isLoaded && !isSignedIn && (
          <DropdownMenuItem asChild>
            <Link href="/sign-in">
              <LogIn className="size-4" aria-hidden="true" />
              {t('signIn')}
            </Link>
          </DropdownMenuItem>
        )}

        {isSignedIn && (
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
            {/* Stay on the same (localized, public) page after signing out. */}
            <DropdownMenuItem onSelect={() => signOut({ redirectUrl: window.location.pathname })}>
              <LogOut className="size-4" aria-hidden="true" />
              {t('signOut')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
