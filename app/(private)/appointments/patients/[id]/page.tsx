import { createClientFormatter, initialsOf } from '@/components/features/clients/client-format';
import {
  ClientDetailView,
  type ClientDetailViewModel,
  type ClientSessionView,
} from '@/components/features/clients/ClientDetailView';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getIntlLocale } from '@/lib/i18n/utils';
import { countryNamer, toClientInvoiceData } from '@/lib/payments/client-billing-details';
import { isValidCustomerId } from '@/lib/utils/customerUtils';
import { loadClientBillingDetails } from '@/server/client-billing-details';
import { type ClientSession, getBookableEvents, getClientDetail } from '@/server/clients';
import { auth } from '@clerk/nextjs/server';
import { notFound, redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  const { id } = await params;
  const now = new Date();
  const [locale, result, events, user] = await Promise.all([
    getPrivateLocale(),
    isValidCustomerId(id) ? getClientDetail({ clerkUserId: userId, clientId: id, now }) : null,
    getBookableEvents(userId),
    getCachedUserById(userId).catch(() => null),
  ]);

  // Not one of this expert's clients (or a made-up id): the app's 404 page.
  if (!result) notFound();

  const { client, timezone } = result;
  const format = createClientFormatter({ locale, timeZone: timezone, now });

  // What this client gave for their invoices, for the checkouts listed on the page.
  const billingDetails = await loadClientBillingDetails([
    ...client.sessions.map((session) =>
      session.payment === 'paid' ? session.checkoutSessionId : null,
    ),
    ...client.packs.map((pack) => (pack.status !== 'cancelled' ? pack.checkoutSessionId : null)),
  ]).catch((error: unknown) => {
    console.error('Error loading client billing details:', error);
    return null;
  });
  const detailsOf = (checkoutSessionId: string | null) =>
    checkoutSessionId ? (billingDetails?.get(checkoutSessionId) ?? null) : null;
  const countryName = countryNamer(getIntlLocale(locale));

  /**
   * What the "Invoice data" window shows for one checkout. A row exists only
   * when something was charged there: a session booked with a pack code has
   * none, and no button.
   */
  const invoiceDataOf = (
    kind: 'session' | 'pack',
    checkoutSessionId: string | null,
    { serviceName, date, shown }: { serviceName: string; date: Date; shown: boolean },
  ) => {
    const details = shown ? detailsOf(checkoutSessionId) : null;
    return details
      ? toClientInvoiceData({
          kind,
          clientName: client.name,
          details,
          serviceName,
          date: format.numericDay(date),
          money: format.money,
          countryName,
        })
      : null;
  };

  const toView = (session: ClientSession): ClientSessionView => ({
    id: session.id,
    startTime: session.startTime,
    dateBlock: format.dateBlock(session.startTime),
    timeRange: `${format.time(session.startTime)} – ${format.time(session.endTime)}`,
    relative: format.relativeDay(session.startTime),
    serviceName: session.serviceName,
    payment: session.payment,
    clientPaidLabel:
      session.clientPaid === null ? null : format.money(session.clientPaid, session.currency),
    youEarnLabel: session.youEarn === null ? null : format.money(session.youEarn, session.currency),
    earningsStatus: session.earningsStatus,
    meetingUrl: session.meetingUrl,
    guestNotes: session.guestNotes,
    invoiceData: invoiceDataOf('session', session.checkoutSessionId, {
      serviceName: session.serviceName,
      date: session.startTime,
      shown: session.payment === 'paid',
    }),
  });

  const view: ClientDetailViewModel = {
    name: client.name,
    email: client.email,
    phone: client.phone,
    initials: initialsOf(client.name),
    clientSinceLabel: format.day(client.firstSeenAt),
    sessionsCount: client.sessionsCount,
    upcomingCount: client.upcomingCount,
    clientPaidLabel: format.money(client.clientPaid, client.currency),
    youEarnedLabel: format.money(client.youEarned, client.currency),
    inBankLabel: format.money(client.paidOutAmount, client.currency),
    packSessionsLeft: client.packSessionsLeft,
    activePacksCount: client.activePacksCount,
    // Sessions are newest first: reverse the upcoming ones so the next is on top.
    upcoming: client.sessions
      .filter((session) => session.startTime > now)
      .toReversed()
      .map(toView),
    past: client.sessions.filter((session) => session.startTime <= now).map(toView),
    packs: client.packs.map((pack) => ({
      id: pack.id,
      name: pack.name,
      status: pack.status,
      sessionsUsed: pack.sessionsUsed,
      sessionsTotal: pack.sessionsTotal,
      sessionsLeft: pack.sessionsLeft,
      purchasedLabel: format.day(pack.purchasedAt),
      expiresLabel: pack.expiresAt ? format.day(pack.expiresAt) : null,
      clientPaidLabel: format.money(pack.clientPaid, pack.currency),
      invoiceData: invoiceDataOf('pack', pack.checkoutSessionId, {
        serviceName: pack.name,
        date: pack.purchasedAt,
        shown: pack.status !== 'cancelled',
      }),
    })),
    booking: events.length ? { username: user?.username ?? userId, events } : null,
    timeZone: timezone,
  };

  return <ClientDetailView client={view} />;
}
