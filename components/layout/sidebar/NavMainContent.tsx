'use client';

import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/layout/sidebar/sidebar';
import { RequireRole } from '@/components/shared/providers/AuthorizationProvider';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import {
  Calendar,
  CheckSquare,
  ChevronLeft,
  Home,
  type LucideIcon,
  MoreHorizontal,
  Users,
  Wallet,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import type { SidebarNavItem } from './types';

const EXPERT_ROLES = ['community_expert', 'top_expert'] as const;
const ADMIN_ROLES = ['admin', 'superadmin'] as const;

/** Exact match, or also the pages below it (an event's edit page, a transfer). */
function matches(pathname: string, url: string, nested = false) {
  return pathname === url || (nested && pathname.startsWith(`${url}/`));
}

function NavLink({
  href,
  label,
  icon: Icon,
  isActive,
}: {
  href: string;
  label: string;
  icon?: LucideIcon;
  isActive: boolean;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={isActive}>
        <Link href={href}>
          {Icon ? <Icon className="size-4" aria-hidden /> : null}
          <span>{label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function NavMainContent({ items }: { items: SidebarNavItem[] }) {
  const t = useTranslations('app.nav');
  const { isMobile } = useSidebar();
  const pathname = usePathname();
  const isAccountSection = pathname.startsWith('/account') || pathname.startsWith('/admin');

  return (
    <div className="relative h-full overflow-hidden">
      <div
        className={cn(
          'transition-transform duration-300 ease-in-out',
          isAccountSection ? '-translate-x-full' : 'translate-x-0',
        )}
        inert={isAccountSection || undefined}
      >
        <SidebarGroup>
          <SidebarMenu>
            <NavLink
              href="/dashboard"
              label={t('items.dashboard')}
              icon={Home}
              isActive={matches(pathname, '/dashboard')}
            />
            <RequireRole roles={[...EXPERT_ROLES]}>
              <NavLink
                href="/setup"
                label={t('items.setup')}
                icon={CheckSquare}
                isActive={matches(pathname, '/setup')}
              />
            </RequireRole>
          </SidebarMenu>
        </SidebarGroup>
        {/* Expert section */}
        <RequireRole roles={[...EXPERT_ROLES]}>
          <>
            <SidebarGroup>
              <SidebarGroupLabel>{t('groups.appointments')}</SidebarGroupLabel>
              <SidebarMenu>
                <NavLink
                  href="/dashboard/earnings"
                  label={t('items.earnings')}
                  icon={Wallet}
                  isActive={matches(pathname, '/dashboard/earnings')}
                />
                <NavLink
                  href="/appointments"
                  label={t('items.bookings')}
                  icon={Calendar}
                  isActive={matches(pathname, '/appointments')}
                />
                <NavLink
                  href="/appointments/patients"
                  label={t('items.clients')}
                  icon={Users}
                  isActive={matches(pathname, '/appointments/patients', true)}
                />
              </SidebarMenu>
            </SidebarGroup>

            <SidebarGroup>
              <SidebarGroupLabel>{t('groups.booking')}</SidebarGroupLabel>
              <SidebarMenu>
                {items.map((item) => (
                  <SidebarMenuItem key={item.url}>
                    <SidebarMenuButton asChild isActive={matches(pathname, item.url, true)}>
                      <Link href={item.url}>
                        <item.icon className="size-4" aria-hidden />
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                    {item.items && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <SidebarMenuAction showOnHover>
                            <MoreHorizontal className="size-4" aria-hidden />
                            <span className="sr-only">{t('more', { item: item.title })}</span>
                          </SidebarMenuAction>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          className="w-48"
                          side={isMobile ? 'bottom' : 'right'}
                          align={isMobile ? 'end' : 'start'}
                        >
                          {item.items.map((subItem) => (
                            <DropdownMenuItem key={subItem.url} asChild>
                              <Link href={subItem.url}>{subItem.title}</Link>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </>
        </RequireRole>
      </div>

      <div
        className={cn(
          'absolute inset-0 transition-transform duration-300 ease-in-out',
          isAccountSection ? 'translate-x-0' : 'translate-x-full',
        )}
        inert={!isAccountSection || undefined}
      >
        <SidebarGroup>
          <SidebarGroupLabel asChild>
            <Link href="/dashboard" className="gap-1 hover:text-sidebar-foreground">
              <ChevronLeft className="size-4" aria-hidden />
              <span>{t('backToDashboard')}</span>
            </Link>
          </SidebarGroupLabel>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>{t('groups.account')}</SidebarGroupLabel>
          <SidebarMenu>
            <NavLink
              href="/account"
              label={t('items.personalInformation')}
              isActive={matches(pathname, '/account')}
            />
            <NavLink
              href="/account/security"
              label={t('items.security')}
              isActive={matches(pathname, '/account/security', true)}
            />
            <NavLink
              href="/account/notifications"
              label={t('items.notifications')}
              isActive={matches(pathname, '/account/notifications', true)}
            />
            <RequireRole roles={[...EXPERT_ROLES]}>
              <NavLink
                href="/account/billing"
                label={t('items.billing')}
                isActive={matches(pathname, '/account/billing', true)}
              />
              <NavLink
                href="/account/identity"
                label={t('items.identity')}
                isActive={matches(pathname, '/account/identity', true)}
              />
            </RequireRole>
          </SidebarMenu>
        </SidebarGroup>

        <RequireRole roles={[...ADMIN_ROLES]}>
          <SidebarGroup>
            <SidebarGroupLabel>{t('groups.administration')}</SidebarGroupLabel>
            <SidebarMenu>
              <NavLink
                href="/admin/users"
                label={t('items.users')}
                isActive={matches(pathname, '/admin/users', true)}
              />
              <NavLink
                href="/admin/categories"
                label={t('items.categories')}
                isActive={matches(pathname, '/admin/categories', true)}
              />
              <NavLink
                href="/admin/payments"
                label={t('items.payments')}
                isActive={matches(pathname, '/admin/payments', true)}
              />
            </SidebarMenu>
          </SidebarGroup>
        </RequireRole>
      </div>
    </div>
  );
}
