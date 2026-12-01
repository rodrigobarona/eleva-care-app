'use client';

import { Callout } from '@/components/shared/page';
import { useTranslations } from 'next-intl';

import { useMinuteClock } from './use-minute-clock';

const HOUR_MS = 60 * 60 * 1000;
/** Holds with this many whole hours left (or fewer) are shown as expiring soon. */
const SOON_HOURS = 2;

/** How long a Multibanco hold has left, updated every minute by one shared clock. */
export function ReservationExpiry({
  expiresAt,
  serverNow,
  heldUntilLabel,
}: {
  expiresAt: number;
  serverNow: number;
  heldUntilLabel: string;
}) {
  const t = useTranslations('app.bookings.card');
  const now = useMinuteClock(serverNow);
  const hoursLeft = Math.max(0, Math.floor((expiresAt - now) / HOUR_MS));
  const soon = hoursLeft <= SOON_HOURS;

  return (
    <Callout tone={soon ? 'danger' : 'warning'} title={t('expiresIn', { hours: hoursLeft })}>
      {t('heldUntil', { date: heldUntilLabel })}
    </Callout>
  );
}
