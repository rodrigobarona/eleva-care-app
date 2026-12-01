'use client';

import { PageHeader } from '@/components/shared/page';
import { usePathname } from 'next/navigation';

type AdminSection = { href: string; title: string; description: string };

/**
 * The admin pages are listed in the sidebar (like the account settings), so
 * the header names the section you're in instead of repeating them as tabs.
 * It also covers the section's sub-pages (a transfer under Payments).
 */
export function AdminHeader({
  sections,
  fallback,
}: {
  sections: AdminSection[];
  fallback: Omit<AdminSection, 'href'>;
}) {
  const pathname = usePathname();
  const current =
    sections.find(
      (section) => pathname === section.href || pathname.startsWith(`${section.href}/`),
    ) ?? fallback;

  return <PageHeader title={current.title} description={current.description} />;
}
