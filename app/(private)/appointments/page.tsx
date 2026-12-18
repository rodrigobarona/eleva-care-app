import { AppointmentCard, type BookingCardView } from '@/components/features/appointments';
import { createClientFormatter } from '@/components/features/clients/client-format';
import {
  Callout,
  EmptyState,
  PageContainer,
  PageHeader,
  PageTabs,
  Panel,
} from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getIntlLocale } from '@/lib/i18n/utils';
import { countryNamer, toClientInvoiceData } from '@/lib/payments/client-billing-details';
import {
  BOOKING_VIEWS,
  type BookingItem,
  BOOKINGS_PAGE_SIZE,
  type BookingsView,
  getBookings,
  parseBookingsLimit,
  parseBookingsView,
} from '@/server/bookings';
import { loadClientBillingDetails } from '@/server/client-billing-details';
import { auth } from '@clerk/nextjs/server';
import { CalendarDays } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

const firstValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const viewHref = (view: BookingsView, limit?: number) => {
  const params = new URLSearchParams();
  if (view !== 'today') params.set('view', view);
  if (limit && limit > BOOKINGS_PAGE_SIZE) params.set('limit', String(limit));
  const search = params.toString();
  return `/appointments${search ? `?${search}` : ''}`;
};

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { userId } = await auth();
  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  const params = await searchParams;
  const view = parseBookingsView(firstValue(params.view));
  const limit = parseBookingsLimit(firstValue(params.limit));
  const now = new Date();

  const [locale, bookings] = await Promise.all([
    getPrivateLocale(),
    getBookings({ clerkUserId: userId, view, limit, now }),
  ]);
  const t = await getTranslations({ locale, namespace: 'app.bookings' });
  const tInvoice = await getTranslations({ locale, namespace: 'app.common.clientInvoice' });
  const format = createClientFormatter({ locale, timeZone: bookings.timezone, now });

  // What each client gave for their invoice, for this expert's own sessions.
  // A row exists only where something was charged, so no other filter is needed.
  const billingDetails = await loadClientBillingDetails(
    bookings.items.map((item) => (item.kind === 'session' ? item.checkoutSessionId : null)),
  ).catch((error: unknown) => {
    console.error('Error loading client billing details:', error);
    return null;
  });
  const countryName = countryNamer(getIntlLocale(locale));

  const toView = (item: BookingItem): BookingCardView => {
    const base = {
      id: item.id,
      startTime: item.startTime,
      clientHref: `/appointments/patients/${item.clientId}`,
      guestEmail: item.guestEmail,
      serviceName: item.serviceName,
      dateBlock: format.dateBlock(item.startTime),
      dateLabel: format.longDay(item.startTime),
      timeRange: `${format.time(item.startTime)} – ${format.time(item.endTime)}`,
      // Every booking on the Today tab is today.
      relative: view === 'today' ? null : format.relativeDay(item.startTime),
      ended: item.endTime <= now,
      cancellable: false,
    };
    if (item.kind === 'reservation') {
      return {
        ...base,
        kind: 'reservation',
        title: item.guestEmail,
        guestPhone: null,
        payment: null,
        meetingUrl: null,
        guestNotes: null,
        invoiceData: null,
        expiresAt: item.expiresAt.getTime(),
        heldUntilLabel: format.dateTime(item.expiresAt),
      };
    }
    const details = item.checkoutSessionId
      ? (billingDetails?.get(item.checkoutSessionId) ?? null)
      : null;
    return {
      ...base,
      kind: 'session',
      cancellable:
        item.startTime > now &&
        item.payment !== 'cancelled' &&
        item.payment !== 'refunded' &&
        item.payment !== 'failed',
      title: item.guestName,
      guestPhone: item.guestPhone,
      payment: item.payment,
      meetingUrl: item.meetingUrl,
      guestNotes: item.guestNotes,
      expiresAt: null,
      heldUntilLabel: null,
      // No row, no button: nothing was charged at this session's own checkout
      // (it was booked with a pack code, or isn't paid yet).
      invoiceData: details
        ? toClientInvoiceData({
            kind: 'session',
            clientName: item.guestName,
            details,
            serviceName: item.serviceName,
            date: format.isoDay(item.startTime),
            money: format.money,
            countryName,
          })
        : null,
    };
  };

  const total = bookings.counts[view];
  const shown = bookings.items.length;

  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('description')} />

      <div className="space-y-6">
        {/* Buttons that are simply missing would look like "no data was given". */}
        {!billingDetails && <Callout tone="warning">{tInvoice('loadError')}</Callout>}
        <PageTabs
          label={t('tabsLabel')}
          tabs={BOOKING_VIEWS.map((tab) => ({
            label: t(`tabs.${tab}`),
            href: viewHref(tab),
            active: tab === view,
            count: bookings.counts[tab],
          }))}
        />

        {shown === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title={t(`empty.${view}.title`)}
            description={t(`empty.${view}.description`)}
            action={
              view === 'all' ? (
                <Button asChild>
                  <Link href="/booking/events">{t('empty.all.action')}</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-4">
            <Panel variant="list" role="list" aria-label={t(`tabs.${view}`)}>
              {bookings.items.map((item) => (
                <AppointmentCard
                  key={`${item.kind}-${item.id}`}
                  booking={toView(item)}
                  serverNow={now.getTime()}
                  timeZone={bookings.timezone}
                />
              ))}
            </Panel>

            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-eleva-neutral-900/60">
                {bookings.hasMore ? `${t('showing', { shown, total })} · ` : null}
                {t('timezone', { timezone: bookings.timezone })}
              </p>
              {bookings.hasMore ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href={viewHref(view, limit + BOOKINGS_PAGE_SIZE)} scroll={false}>
                    {t('showMore')}
                  </Link>
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </PageContainer>
  );
}
