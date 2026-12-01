'use client';

import type { EventTable } from '@/drizzle/schema';
import type { ContentLocale } from '@/lib/i18n/content';
import type { InferSelectModel } from 'drizzle-orm';

import { EventForm } from './EventForm';

// Create Event type from the EventTable schema
type Event = InferSelectModel<typeof EventTable>;

export function EventFormWrapper({
  event,
  meetingsCount,
  translationLocales,
}: {
  event: Event;
  meetingsCount: number;
  /** Languages to translate the name and description into. */
  translationLocales: ContentLocale[];
}) {
  return (
    <EventForm
      key={event.id}
      meetingsCount={meetingsCount}
      translationLocales={translationLocales}
      event={{
        ...event,
        description: event.description ?? undefined,
        stripeProductId: event.stripeProductId ?? undefined,
        stripePriceId: event.stripePriceId ?? undefined,
      }}
    />
  );
}
