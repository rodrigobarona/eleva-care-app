import { createClientFormatter, initialsOf } from '@/components/features/clients/client-format';
import {
  BackToClients,
  ClientDetailView,
  type ClientDetailViewModel,
  type ClientSessionView,
} from '@/components/features/clients/ClientDetailView';
import { Button } from '@/components/ui/button';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { isValidCustomerId } from '@/lib/utils/customerUtils';
import { type ClientSession, getBookableEvents, getClientDetail } from '@/server/clients';
import { auth } from '@clerk/nextjs/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';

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

  if (!result) {
    return (
      <div className="container max-w-5xl space-y-6 py-8">
        <BackToClients />
        <div className="rounded-lg border border-dashed px-6 py-14 text-center">
          <h1 className="text-lg font-medium">Client not found</h1>
          <p className="mb-6 mt-1 text-sm text-muted-foreground">
            This client doesn&apos;t exist or has no bookings with you.
          </p>
          <Button asChild variant="outline">
            <Link href="/appointments/patients">Back to clients</Link>
          </Button>
        </div>
      </div>
    );
  }

  const { client, timezone } = result;
  const format = createClientFormatter({ locale, timeZone: timezone, now });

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
    })),
    booking: events.length ? { username: user?.username ?? userId, events } : null,
  };

  return <ClientDetailView client={view} />;
}
