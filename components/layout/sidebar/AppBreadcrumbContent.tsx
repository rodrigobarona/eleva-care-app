'use client';

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import React from 'react';

/** Segments whose page has a different name in the sidebar. */
const SEGMENT_LABELS: Record<string, string> = {
  appointments: 'Bookings',
  patients: 'Clients',
  expert: 'Profile',
  schedule: 'Calendar',
};

/**
 * Parent paths that have a page of their own. Others (`/booking`, `/admin`,
 * an event slug, a pack id) are shown as plain text: linking them would 404.
 */
const LINKABLE_PATHS = new Set([
  '/account',
  '/account/identity',
  '/admin/payments',
  '/appointments',
  '/appointments/patients',
  '/booking/events',
  '/booking/packs',
  '/booking/schedule',
  '/dashboard',
]);

/** Pages addressed by an opaque id: name them, don't show the id. */
const ID_LABELS: Record<string, string> = {
  patients: 'Client',
  packs: 'Pack',
  payments: 'Transfer',
};

function segmentLabel(paths: string[], index: number) {
  const path = paths[index];
  const parent = paths[index - 1];
  if (
    parent &&
    ID_LABELS[parent] &&
    !SEGMENT_LABELS[path] &&
    path !== 'new' &&
    path !== 'purchases'
  )
    return ID_LABELS[parent];
  return (
    SEGMENT_LABELS[path] ??
    path
      .split('-')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  );
}

export function AppBreadcrumbContent() {
  const pathname = usePathname();
  const paths = pathname.split('/').filter(Boolean);

  return (
    <Breadcrumb>
      <BreadcrumbList>
        {paths.map((path, index) => {
          const isLast = index === paths.length - 1;
          const href = `/${paths.slice(0, index + 1).join('/')}`;
          const label = segmentLabel(paths, index);

          return (
            <React.Fragment key={href}>
              <BreadcrumbItem>
                {isLast ? (
                  <BreadcrumbPage>{label}</BreadcrumbPage>
                ) : LINKABLE_PATHS.has(href) ? (
                  <BreadcrumbLink asChild>
                    <Link href={href}>{label}</Link>
                  </BreadcrumbLink>
                ) : (
                  <span>{label}</span>
                )}
              </BreadcrumbItem>
              {!isLast && <BreadcrumbSeparator />}
            </React.Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
