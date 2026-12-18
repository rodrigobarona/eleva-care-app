'use client';

import { RecordDialog } from '@/components/features/appointments/RecordDialog';
import { CancelSessionDialog } from '@/components/features/cancellations/CancelSessionDialog';
import { PAYMENT_TONES } from '@/components/features/clients/client-format';
import { ClientInvoiceDataDialog } from '@/components/features/invoicing/ClientInvoiceDataDialog';
import { StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import type { ClientInvoiceData } from '@/lib/payments/client-billing-details';
import { cn } from '@/lib/utils';
import type { ClientSessionPayment } from '@/server/clients';
import { Mail, Phone, Video } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

import { ReservationExpiry } from './ReservationExpiry';

/** One booking, with every date already formatted on the server (expert's timezone). */
export type BookingCardView = {
  /** A booked session, or a slot held while a Multibanco payment is pending. */
  kind: 'session' | 'reservation';
  id: string;
  startTime: Date;
  clientHref: string;
  /** Client name (reservations store only the email). */
  title: string;
  guestEmail: string;
  guestPhone: string | null;
  serviceName: string;
  dateBlock: { weekday: string; day: string; month: string };
  /** "Tuesday, 3 December 2025" */
  dateLabel: string;
  /** "10:00 – 10:50" */
  timeRange: string;
  /** "today", "in 3 days"… */
  relative: string | null;
  payment: ClientSessionPayment | null;
  meetingUrl: string | null;
  guestNotes: string | null;
  /** What the client gave for their invoice; null unless the session is paid. */
  invoiceData: ClientInvoiceData | null;
  /** The session has finished. */
  ended: boolean;
  /** Not started and still happening: the expert may cancel it. */
  cancellable: boolean;
  /** Reservations: when the hold is released (ms) and that time, formatted. */
  expiresAt: number | null;
  heldUntilLabel: string | null;
};

/**
 * A row of the Bookings list (render inside `Panel variant="list"`). A client
 * component so its labels use the app locale from the private layout's provider.
 */
export function AppointmentCard({
  booking,
  serverNow,
  timeZone,
}: {
  booking: BookingCardView;
  /** Render time (ms), for the reservation countdown while hydrating. */
  serverNow: number;
  /** The expert's schedule timezone. */
  timeZone: string;
}) {
  const t = useTranslations('app.bookings.card');
  const isReservation = booking.kind === 'reservation';
  const cancelled =
    booking.payment === 'refunded' ||
    booking.payment === 'failed' ||
    booking.payment === 'cancelled';

  return (
    <div role="listitem" className="flex gap-4 px-4 py-4">
      <div
        className={cn(
          'flex w-14 shrink-0 flex-col items-center self-start rounded-lg border border-eleva-neutral-200 py-1.5 text-center leading-tight',
          cancelled && 'opacity-60',
        )}
        aria-hidden
      >
        <span className="text-[11px] font-medium uppercase text-eleva-neutral-900/60">
          {booking.dateBlock.month}
        </span>
        <span className="text-xl font-semibold tabular-nums text-eleva-neutral-900">
          {booking.dateBlock.day}
        </span>
        <span className="text-[11px] text-eleva-neutral-900/60">{booking.dateBlock.weekday}</span>
      </div>

      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <Link
              href={booking.clientHref}
              className={cn(
                'font-medium text-eleva-neutral-900 underline-offset-4 hover:text-eleva-primary hover:underline',
                cancelled && 'text-eleva-neutral-900/60 line-through',
              )}
            >
              {booking.title}
            </Link>
            <p className="text-sm text-eleva-neutral-900/70">
              <span className="sr-only">{booking.dateLabel}, </span>
              <span className="tabular-nums">{booking.timeRange}</span> · {booking.serviceName}
              {booking.relative ? (
                <span className="text-eleva-primary"> · {booking.relative}</span>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {isReservation ? (
              <StatusBadge tone="warning">{t('awaitingMultibanco')}</StatusBadge>
            ) : booking.payment ? (
              <StatusBadge tone={PAYMENT_TONES[booking.payment]}>
                {t(`payment.${booking.payment}`)}
              </StatusBadge>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-eleva-neutral-900/70">
          <a
            href={`mailto:${booking.guestEmail}`}
            className="inline-flex min-w-0 items-center gap-1.5 hover:text-eleva-primary"
          >
            <Mail className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{booking.guestEmail}</span>
          </a>
          {booking.guestPhone ? (
            <a
              href={`tel:${booking.guestPhone.replace(/[^\d+]/g, '')}`}
              className="inline-flex items-center gap-1.5 hover:text-eleva-primary"
            >
              <Phone className="size-4 shrink-0" aria-hidden />
              {booking.guestPhone}
            </a>
          ) : null}
        </div>

        {isReservation && booking.expiresAt !== null && booking.heldUntilLabel ? (
          <ReservationExpiry
            expiresAt={booking.expiresAt}
            serverNow={serverNow}
            heldUntilLabel={booking.heldUntilLabel}
          />
        ) : null}

        {booking.guestNotes ? (
          <blockquote className="border-l-2 border-eleva-neutral-200 pl-3 text-sm text-eleva-neutral-900/70">
            <span className="text-xs font-medium text-eleva-neutral-900">{t('clientNote')} </span>
            {booking.guestNotes}
          </blockquote>
        ) : null}

        {!isReservation ? (
          <div className="flex flex-wrap gap-2">
            {booking.meetingUrl && !booking.ended && !cancelled ? (
              <Button size="sm" asChild>
                <a href={booking.meetingUrl} target="_blank" rel="noopener noreferrer">
                  <Video aria-hidden />
                  {t('join')}
                </a>
              </Button>
            ) : null}
            <RecordDialog
              meetingId={booking.id}
              guestName={booking.title}
              guestEmail={booking.guestEmail}
              appointmentDate={booking.startTime}
              timeZone={timeZone}
            />
            {booking.invoiceData ? <ClientInvoiceDataDialog data={booking.invoiceData} /> : null}
            {booking.cancellable && !cancelled ? (
              <CancelSessionDialog meetingId={booking.id} clientName={booking.title} />
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
