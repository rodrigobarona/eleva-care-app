'use client';

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import React from 'react';

type NavTranslator = ReturnType<typeof useTranslations<'app.nav'>>;

/**
 * Labels for path segments, the same names as the sidebar and page titles.
 * `/account` is "Personal information" on its own page, "Account" above
 * its sub-pages.
 */
function knownSegmentLabel(t: NavTranslator, segment: string, isLast: boolean) {
  switch (segment) {
    case 'dashboard':
      return t('items.dashboard');
    case 'earnings':
      return t('items.earnings');
    case 'setup':
      return t('items.setup');
    case 'appointments':
      return t('items.bookings');
    case 'patients':
      return t('items.clients');
    case 'booking':
      return t('breadcrumb.booking');
    case 'events':
      return t('items.events');
    case 'packs':
      return t('items.packs');
    case 'purchases':
      return t('subItems.purchases');
    case 'schedule':
      return t('items.calendar');
    case 'limits':
      return t('breadcrumb.limits');
    case 'expert':
      return t('items.profile');
    case 'account':
      return isLast ? t('items.personalInformation') : t('breadcrumb.account');
    case 'security':
      return t('items.security');
    case 'notifications':
      return t('items.notifications');
    case 'billing':
      return t('items.billing');
    case 'identity':
      return t('items.identity');
    case 'callback':
      return t('breadcrumb.verifying');
    case 'success':
      return t('breadcrumb.verified');
    case 'admin':
      return t('breadcrumb.admin');
    case 'users':
      return t('items.users');
    case 'categories':
      return t('items.categories');
    case 'payments':
      return t('items.payments');
    case 'new':
      return t('breadcrumb.new');
    case 'edit':
      return t('breadcrumb.edit');
    default:
      return null;
  }
}

/**
 * Parent paths that have a page of their own. Others (`/booking`, an event
 * slug, a pack id) are shown as plain text: linking them would 404.
 */
const LINKABLE_PATHS = new Set([
  '/account',
  '/account/identity',
  '/admin',
  '/admin/payments',
  '/appointments',
  '/appointments/patients',
  '/booking/events',
  '/booking/packs',
  '/booking/schedule',
  '/dashboard',
]);

/** Pages addressed by an opaque id: name them, don't show the id. */
const ID_PARENTS: Record<string, 'client' | 'pack' | 'transfer'> = {
  patients: 'client',
  packs: 'pack',
  payments: 'transfer',
};

function segmentLabel(t: NavTranslator, paths: string[], index: number) {
  const path = paths[index];
  const parent = paths[index - 1];
  const isLast = index === paths.length - 1;
  const known = knownSegmentLabel(t, path, isLast);

  if (parent && ID_PARENTS[parent] && path !== 'new' && path !== 'purchases') {
    return t(`breadcrumb.${ID_PARENTS[parent]}`);
  }
  if (known) return known;
  // An event slug and the like: "my-first-session" → "My First Session".
  return path
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function AppBreadcrumbContent() {
  const t = useTranslations('app.nav');
  const pathname = usePathname();
  const paths = pathname.split('/').filter(Boolean);

  return (
    <Breadcrumb aria-label={t('breadcrumb.label')}>
      <BreadcrumbList>
        {paths.map((path, index) => {
          const isLast = index === paths.length - 1;
          const href = `/${paths.slice(0, index + 1).join('/')}`;
          const label = segmentLabel(t, paths, index);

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
