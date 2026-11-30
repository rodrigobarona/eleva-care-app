/** One client, with every date and amount already formatted on the server. */
export type ClientRow = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  initials: string;
  sessionsCount: number;
  upcomingCount: number;
  packSessionsLeft: number;
  next: { label: string; relative: string | null } | null;
  lastLabel: string | null;
  clientPaid: number;
  clientPaidLabel: string;
  /** For sorting: next session start (ms) and latest activity (ms). */
  nextAt: number | null;
  lastActivityAt: number;
};

export type ClientFilter = 'all' | 'upcoming' | 'packs';
export type ClientSort = 'next' | 'recent' | 'name' | 'paid';

export const SORT_LABELS: Record<ClientSort, string> = {
  next: 'Next session',
  recent: 'Recent activity',
  name: 'Name (A–Z)',
  paid: 'Client paid',
};

export function parseClientFilter(value: string | undefined): ClientFilter {
  return value === 'upcoming' || value === 'packs' ? value : 'all';
}

export function parseClientSort(value: string | undefined): ClientSort {
  return value && value in SORT_LABELS ? (value as ClientSort) : 'next';
}
