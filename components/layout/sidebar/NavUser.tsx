'use client';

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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useClerk, useUser } from '@clerk/nextjs';
import {
  BadgeCheck,
  BanknoteIcon,
  Bell,
  ChevronsUpDown,
  CreditCard,
  Home,
  Lock,
  LogOut,
  Shield,
  Users,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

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
            <DropdownMenuGroup>
              <DropdownMenuItem asChild>
                <Link href="/account">
                  <Home className="size-4" aria-hidden />
                  <span>{t('items.personalInformation')}</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/account/billing">
                  <CreditCard className="size-4" aria-hidden />
                  <span>{t('items.billing')}</span>
                </Link>
              </DropdownMenuItem>
              <RequireRole roles={['community_expert', 'top_expert']}>
                <DropdownMenuItem asChild>
                  <Link href="/dashboard/earnings">
                    <BanknoteIcon className="size-4" aria-hidden />
                    <span>{t('items.earnings')}</span>
                  </Link>
                </DropdownMenuItem>
              </RequireRole>
              <DropdownMenuItem asChild>
                <Link href="/account/identity">
                  <BadgeCheck className="size-4" aria-hidden />
                  <span>{t('items.identity')}</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/account/security">
                  <Shield className="size-4" aria-hidden />
                  <span>{t('items.security')}</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/account/notifications">
                  <Bell className="size-4" aria-hidden />
                  <span>{t('items.notifications')}</span>
                </Link>
              </DropdownMenuItem>
              <RequireRole roles={['admin', 'superadmin']}>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/admin/users">
                    <Users className="size-4" aria-hidden />
                    <span>{t('userMenu.administration')}</span>
                  </Link>
                </DropdownMenuItem>
              </RequireRole>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/account/security">
                <Lock className="size-4" aria-hidden />
                <span>{t('userMenu.privacy')}</span>
              </Link>
            </DropdownMenuItem>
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

// Attach Skeleton component as a static property
NavUser.Skeleton = NavUserSkeleton;
