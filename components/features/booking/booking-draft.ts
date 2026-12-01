/**
 * Booking details kept in this browser tab only (sessionStorage), so a guest
 * who reloads, goes back, or cancels on Stripe finds their details again
 * without them ever being written to the URL (history, analytics, logs).
 */

export type BookingDraft = {
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  guestNotes: string;
};

const draftKey = (eventId: string) => `eleva:booking-draft:${eventId}`;
const checkoutKey = (eventId: string) => `eleva:booking-checkout:${eventId}`;

function read(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // Storage blocked (private mode, quota): the form still works, it just
    // won't remember the details.
  }
}

export function readBookingDraft(eventId: string): Partial<BookingDraft> | null {
  const raw = read(draftKey(eventId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<BookingDraft>;
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

export function saveBookingDraft(eventId: string, draft: Partial<BookingDraft>) {
  write(draftKey(eventId), JSON.stringify(draft));
}

/** The Stripe checkout this tab opened and hasn't finished. */
export function readOpenCheckout(eventId: string): string | null {
  return read(checkoutKey(eventId));
}

export function saveOpenCheckout(eventId: string, sessionId: string | null) {
  write(checkoutKey(eventId), sessionId);
}

/** Forgets the guest's details once the booking is done. */
export function clearBookingDraft(eventId: string) {
  write(draftKey(eventId), null);
  write(checkoutKey(eventId), null);
}

/** Closes an unfinished checkout so its slot hold is released right away. */
export async function releaseCheckout(sessionId: string) {
  try {
    await fetch('/api/checkout/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
      keepalive: true,
    });
  } catch {
    // Not critical: the hold expires with the checkout.
  }
}
