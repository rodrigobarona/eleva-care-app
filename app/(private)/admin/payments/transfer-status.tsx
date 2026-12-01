'use client';

import { StatusBadge, type StatusTone } from '@/components/shared/page';
import { getIntlLocale } from '@/lib/i18n/utils';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

const STATUS_TONES: Record<string, StatusTone> = {
  PENDING: 'warning',
  APPROVED: 'info',
  READY: 'info',
  COMPLETED: 'success',
  PAID_OUT: 'success',
  FAILED: 'danger',
  DISPUTED: 'danger',
  REFUNDED: 'neutral',
};

type KnownStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'READY'
  | 'COMPLETED'
  | 'FAILED'
  | 'REFUNDED'
  | 'DISPUTED'
  | 'PAID_OUT';

function isKnownStatus(status: string): status is KnownStatus {
  return status in STATUS_TONES;
}

/** A payment transfer's status as a badge (unknown statuses shown as is). */
export function TransferStatusBadge({ status, icon }: { status: string; icon?: ReactNode }) {
  const t = useTranslations('app.admin.payments.status');
  return (
    <StatusBadge tone={STATUS_TONES[status] ?? 'neutral'}>
      {icon}
      {isKnownStatus(status) ? t(status) : status}
    </StatusBadge>
  );
}

/**
 * Formats dates and times in the app's locale and time zone ("1 Dec 2026,
 * 14:30"); the same on the server and in the browser.
 */
export function useDateTimeFormatter() {
  const intlLocale = getIntlLocale(useLocale());
  const timeZone = useTimeZone();
  const formatter = new Intl.DateTimeFormat(intlLocale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  });
  return {
    intlLocale,
    formatDateTime: (value: Date | string) => formatter.format(new Date(value)),
  };
}
