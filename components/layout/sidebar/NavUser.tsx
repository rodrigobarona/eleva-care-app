'use client';

import { APP_LANGUAGES, LANGUAGE_NATIVE_NAMES } from '@/components/features/i18n/languages';
import { useAppLanguage } from '@/components/features/i18n/use-app-language';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/layout/sidebar/sidebar';
import type { SidebarUser } from '@/components/layout/sidebar/types';
import { RequireRole } from '@/components/shared/providers/AuthorizationProvider';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { contentLocaleTag, isContentLocale } from '@/lib/i18n/content';
import { useClerk, useUser } from '@clerk/nextjs';
import { ChevronsUpDown, Languages, LogOut, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

import { ACCOUNT_NAV, ADMIN_NAV, ADMIN_ROLES, EXPERT_ROLES } from './account-nav';

function NavUserSkeleton() {
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <div className="flex w-full items-center gap-3 rounded-lg px-3 py-2">
          <Skeleton className="size-8 shrink-0 rounded-lg" />
          <div className="grid flex-1 gap-1">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-32" />
          </div>
          <Skeleton className="size-4 shrink-0" />
        </div>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function NavUser({ initialUser }: { initialUser?: SidebarUser }) {
  const t = useTranslations('app.nav');
  const { user: clerkUser, isLoaded } = useUser();
  const { signOut } = useClerk();
  const { isMobile } = useSidebar();
  // Clerk's user once its browser script has loaded (null = signed out);
  // the server's until then.
  const user: SidebarUser | null = !isLoaded
    ? (initialUser ?? null)
    : clerkUser
      ? {
          username: clerkUser.username,
          fullName: clerkUser.fullName ?? '',
          firstName: clerkUser.firstName,
          lastName: clerkUser.lastName,
          imageUrl: clerkUser.imageUrl,
          email: clerkUser.primaryEmailAddress?.emailAddress ?? null,
        }
      : null;
  // Keep the footer's space while Clerk's script loads (no server copy).
  if (!user) return <NavUserSkeleton />;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <Avatar className="size-8 shrink-0 rounded-lg">
                <AvatarImage src={user.imageUrl} alt={user.fullName || ''} />
                <AvatarFallback className="rounded-lg">
                  {user.firstName?.[0]}
                  {user.lastName?.[0]}
                </AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left text-sm">
                <span className="truncate font-semibold">{user.fullName}</span>
                <span className="truncate text-xs">{user.email}</span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" aria-hidden />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-lg"
            side={isMobile ? 'bottom' : 'right'}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <Link
                href="/account"
                className="flex items-center gap-2 rounded-md px-1 py-1.5 text-left text-sm transition-colors hover:bg-accent"
              >
                <Avatar className="size-8 rounded-lg">
                  <AvatarImage src={user.imageUrl} alt={user.fullName || ''} />
                  <AvatarFallback className="rounded-lg">
                    {user.firstName?.[0]}
                    {user.lastName?.[0]}
                  </AvatarFallback>
                </Avatar>
                <div className="grid flex-1">
                  <span className="text-sm font-medium text-foreground">{user.fullName}</span>
                  <span className="text-xs text-muted-foreground">{user.email}</span>
                </div>
              </Link>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {/* Same pages, order and icons as the account settings sidebar. */}
            <DropdownMenuGroup>
              {ACCOUNT_NAV.map((item) => {
                const entry = (
                  <DropdownMenuItem key={item.href} asChild>
                    <Link href={item.href}>
                      <item.icon className="size-4" aria-hidden />
                      <span>{t(`items.${item.labelKey}`)}</span>
                    </Link>
                  </DropdownMenuItem>
                );
                return item.expertOnly ? (
                  <RequireRole key={item.href} roles={[...EXPERT_ROLES]}>
                    {entry}
                  </RequireRole>
                ) : (
                  entry
                );
              })}
            </DropdownMenuGroup>
            <RequireRole roles={[...ADMIN_ROLES]}>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href={ADMIN_NAV[0].href}>
                  <ShieldCheck className="size-4" aria-hidden />
                  <span>{t('userMenu.administration')}</span>
                </Link>
              </DropdownMenuItem>
            </RequireRole>
            <DropdownMenuSeparator />
            <LanguageSubmenu label={t('userMenu.language')} />
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => signOut({ redirectUrl: '/' })}>
              <LogOut className="size-4" aria-hidden />
              <span>{t('userMenu.logOut')}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/** The expert area's language, saved for the user (see setPreferredLocale). */
function LanguageSubmenu({ label }: { label: string }) {
  const { current, change, isPending } = useAppLanguage();

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={isPending} className="gap-2">
        <Languages className="size-4" aria-hidden />
        <span className="flex-1">{label}</span>
        <span className="text-xs text-muted-foreground">{LANGUAGE_NATIVE_NAMES[current]}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup
          value={current}
          onValueChange={(value) => {
            if (isContentLocale(value)) change(value);
          }}
        >
          {APP_LANGUAGES.map((locale) => (
            <DropdownMenuRadioItem key={locale} value={locale} lang={contentLocaleTag(locale)}>
              {LANGUAGE_NATIVE_NAMES[locale]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// Attach Skeleton component as a static property
NavUser.Skeleton = NavUserSkeleton;
