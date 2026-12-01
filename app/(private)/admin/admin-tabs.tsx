'use client';

import { type PageTab, PageTabs } from '@/components/shared/page';
import { usePathname } from 'next/navigation';

/** The admin tabs; a tab stays active on its sub-pages (a transfer's page). */
export function AdminTabs({ tabs, label }: { tabs: Omit<PageTab, 'active'>[]; label: string }) {
  const pathname = usePathname();

  return (
    <PageTabs
      label={label}
      tabs={tabs.map((tab) => ({
        ...tab,
        active: pathname === tab.href || pathname.startsWith(`${tab.href}/`),
      }))}
    />
  );
}
