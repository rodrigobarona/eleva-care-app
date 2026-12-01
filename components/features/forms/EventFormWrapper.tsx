'use client';

import type { EventTable } from '@/drizzle/schema';
import type { InferSelectModel } from 'drizzle-orm';

import { EventForm } from './EventForm';

// Create Event type from the EventTable schema
type Event = InferSelectModel<typeof EventTable>;

export function EventFormWrapper({
  event,
  meetingsCount,
}: {
  event: Event;
  meetingsCount: number;
}) {
  return (
    <EventForm
      key={event.id}
      meetingsCount={meetingsCount}
      event={{
        ...event,
        description: event.description ?? undefined,
        stripeProductId: event.stripeProductId ?? undefined,
        stripePriceId: event.stripePriceId ?? undefined,
      }}
    />
  );
}
