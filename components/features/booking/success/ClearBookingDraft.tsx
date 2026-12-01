'use client';

import { clearBookingDraft } from '@/components/features/booking/booking-draft';
import { useEffect } from 'react';

/** Forgets the guest's details kept in this tab once the booking exists. */
export function ClearBookingDraft({ eventId }: { eventId: string }) {
  useEffect(() => {
    clearBookingDraft(eventId);
  }, [eventId]);
  return null;
}
