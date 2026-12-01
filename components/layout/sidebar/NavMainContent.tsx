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
  ChevronLeft,
  LayoutDashboard,
  type LucideIcon,
  MoreHorizontal,
  Users,
  Wallet,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { ACCOUNT_NAV, ADMIN_NAV, ADMIN_ROLES, EXPERT_ROLES } from './account-nav';
import type { SidebarNavItem } from './types';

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
              icon={LayoutDashboard}
              isActive={matches(pathname, '/dashboard')}
            />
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
            {ACCOUNT_NAV.map((item) => {
              const link = (
                <NavLink
                  key={item.href}
                  href={item.href}
                  label={t(`items.${item.labelKey}`)}
                  icon={item.icon}
                  // "/account" is its own page; the others keep their sub-pages.
                  isActive={matches(pathname, item.href, item.href !== '/account')}
                />
              );
              return item.expertOnly ? (
                <RequireRole key={item.href} roles={[...EXPERT_ROLES]}>
                  {link}
                </RequireRole>
              ) : (
                link
              );
            })}
          </SidebarMenu>
        </SidebarGroup>

        <RequireRole roles={[...ADMIN_ROLES]}>
          <SidebarGroup>
            <SidebarGroupLabel>{t('groups.administration')}</SidebarGroupLabel>
            <SidebarMenu>
              {ADMIN_NAV.map((item) => (
                <NavLink
                  key={item.href}
                  href={item.href}
                  label={t(`items.${item.labelKey}`)}
                  icon={item.icon}
                  isActive={matches(pathname, item.href, true)}
                />
              ))}
            </SidebarMenu>
          </SidebarGroup>
        </RequireRole>
      </div>
    </div>
  );
}
