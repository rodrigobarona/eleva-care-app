'use client';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Link } from '@/lib/i18n/navigation';
import { useUser } from '@clerk/nextjs';
import { Info, LogIn, Menu } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { AccountMenuItems, AccountMenuLabel, useAccountIdentity } from './HeaderAccountMenu';

interface HeaderMobileMenuProps {
  /** True while the header sits transparent over the dark home hero. */
  onDark: boolean;
}

/**
 * Phone-only (< sm) menu for the public header. "Find an Expert" stays visible
 * in the bar; this menu holds "Our Mission" and sign-in, or the account
 * actions (Dashboard, Account settings, Sign out) when signed in.
 */
export function HeaderMobileMenu({ onDark }: HeaderMobileMenuProps) {
  const { isLoaded, isSignedIn, user } = useUser();
  const t = useTranslations('Header');
  const { initials } = useAccountIdentity();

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
            <AccountMenuLabel />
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

        {isSignedIn && <AccountMenuItems />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
