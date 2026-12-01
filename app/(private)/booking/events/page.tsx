import { EventsList } from '@/components/features/booking/EventsList';
import { db } from '@/drizzle/db';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';

export default async function EventsPage() {
  const { userId } = await auth();

  if (!userId) {
    redirect(`${process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL}`);
  }

  // Cached user lookup and events in parallel; the "events" setup step is
  // marked when an event is saved, not here.
  const [user, events] = await Promise.all([
    getCachedUserById(userId),
    db.query.EventTable.findMany({
      where: ({ clerkUserId }, { eq }) => eq(clerkUserId, userId),
      orderBy: ({ order }, { asc }) => asc(order),
    }),
  ]);
  const username = user?.username ?? userId;

  return <EventsList initialEvents={events} username={username} />;
}
