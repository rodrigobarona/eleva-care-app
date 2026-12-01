'use client';

import * as React from 'react';

/**
 * Extra display details for the booking layout that come from the expert's
 * content settings, provided by the booking page so MeetingForm can pass
 * through unchanged.
 */
export type BookingContentDetails = {
  /** "Sessions in Portuguese and English", already in the page's language. */
  sessionLanguagesLabel?: string | null;
  /** `lang` of the service title/description when not in the page's language. */
  titleLang?: string;
  descriptionLang?: string;
};

const BookingContentContext = React.createContext<BookingContentDetails>({});

export function BookingContentProvider({
  value,
  children,
}: {
  value: BookingContentDetails;
  children: React.ReactNode;
}) {
  return <BookingContentContext.Provider value={value}>{children}</BookingContentContext.Provider>;
}

export function useBookingContent(): BookingContentDetails {
  return React.useContext(BookingContentContext);
}
