import { createClientFormatter, initialsOf } from '@/components/features/clients/client-format';
import {
  type ClientRow,
  parseClientFilter,
  parseClientSort,
} from '@/components/features/clients/client-list-state';
import { ClientsList } from '@/components/features/clients/ClientsList';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { getClients } from '@/server/clients';
import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

const firstValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { userId } = await auth();
  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  const now = new Date();
  const [params, locale, { clients, timezone }] = await Promise.all([
    searchParams,
    getPrivateLocale(),
    getClients({ clerkUserId: userId, now }),
  ]);
  const format = createClientFormatter({ locale, timeZone: timezone, now });

  const rows: ClientRow[] = clients.map((client) => ({
    id: client.id,
    name: client.name,
    email: client.email,
    phone: client.phone,
    initials: initialsOf(client.name),
    sessionsCount: client.sessionsCount,
    upcomingCount: client.upcomingCount,
    packSessionsLeft: client.packSessionsLeft,
    next: client.nextSessionAt
      ? {
          label: format.dateTime(client.nextSessionAt),
          relative: format.relativeDay(client.nextSessionAt),
        }
      : null,
    lastLabel: client.lastSessionAt ? format.day(client.lastSessionAt) : null,
    clientPaid: client.clientPaid,
    clientPaidLabel: format.money(client.clientPaid, client.currency),
    nextAt: client.nextSessionAt?.getTime() ?? null,
    lastActivityAt: (client.lastSessionAt ?? client.firstSeenAt).getTime(),
  }));
  const upcoming = rows.filter((row) => row.upcomingCount > 0).length;

  return (
    <div className="container max-w-5xl space-y-6 py-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Clients</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {rows.length === 0
            ? 'Everyone who books a session or buys a pack with you.'
            : `${rows.length} ${rows.length === 1 ? 'client' : 'clients'} · ${upcoming} with a session coming up`}
        </p>
      </div>

      <ClientsList
        rows={rows}
        initialQuery={firstValue(params.q) ?? ''}
        initialFilter={parseClientFilter(firstValue(params.show))}
        initialSort={parseClientSort(firstValue(params.sort))}
      />
    </div>
  );
}
