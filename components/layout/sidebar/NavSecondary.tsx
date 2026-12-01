'use client';

import type * as React from 'react';
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/layout/sidebar/sidebar';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import type { SidebarNavItem } from './types';

interface NavSecondaryProps extends React.ComponentPropsWithoutRef<typeof SidebarGroup> {
  items: Omit<SidebarNavItem, 'items'>[];
}

export function NavSecondary({ items, ...props }: NavSecondaryProps) {
  const pathname = usePathname();
  return (
    <SidebarGroup {...props}>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => (
            <SidebarMenuItem key={item.url}>
              <SidebarMenuButton asChild size="sm" isActive={pathname === item.url}>
                <Link href={item.url}>
                  <item.icon className="size-4" aria-hidden />
                  <span>{item.title}</span>
                  {item.badgeLabel ? <span className="sr-only">, {item.badgeLabel}</span> : null}
                </Link>
              </SidebarMenuButton>
              {item.badge ? (
                <SidebarMenuBadge aria-hidden className="text-eleva-primary">
                  {item.badge}
                </SidebarMenuBadge>
              ) : null}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
