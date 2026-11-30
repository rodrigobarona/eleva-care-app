'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { CalendarClock, ChevronRight, PlusCircle, Search, Users, X } from 'lucide-react';
import Link from 'next/link';
import React from 'react';

import {
  type ClientFilter,
  type ClientRow,
  type ClientSort,
  SORT_LABELS,
} from './client-list-state';

function sortRows(rows: ClientRow[], sort: ClientSort) {
  return rows.toSorted((left, right) => {
    switch (sort) {
      case 'name':
        return left.name.localeCompare(right.name);
      case 'paid':
        return right.clientPaid - left.clientPaid;
      case 'recent':
        return right.lastActivityAt - left.lastActivityAt;
      default:
        // Soonest next session first, then everyone else by latest activity.
        if (left.nextAt !== null && right.nextAt !== null) return left.nextAt - right.nextAt;
        if (left.nextAt !== null) return -1;
        if (right.nextAt !== null) return 1;
        return right.lastActivityAt - left.lastActivityAt;
    }
  });
}

function matches(row: ClientRow, query: string) {
  if (!query) return true;
  const digits = query.replace(/\D/g, '');
  return (
    row.name.toLowerCase().includes(query) ||
    row.email.toLowerCase().includes(query) ||
    Boolean(digits && row.phone?.replace(/\D/g, '').includes(digits))
  );
}

/** Keeps search, filter and sort in the URL, so going back to the list restores them. */
function useUrlState(query: string, filter: ClientFilter, sort: ClientSort) {
  React.useEffect(() => {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (filter !== 'all') params.set('show', filter);
    if (sort !== 'next') params.set('sort', sort);
    const search = params.toString();
    const url = `${window.location.pathname}${search ? `?${search}` : ''}`;
    if (url !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(window.history.state, '', url);
    }
  }, [query, filter, sort]);
}

export function ClientsList({
  rows,
  initialQuery = '',
  initialFilter = 'all',
  initialSort = 'next',
}: {
  rows: ClientRow[];
  initialQuery?: string;
  initialFilter?: ClientFilter;
  initialSort?: ClientSort;
}) {
  const [query, setQuery] = React.useState(initialQuery);
  const [filter, setFilter] = React.useState<ClientFilter>(initialFilter);
  const [sort, setSort] = React.useState<ClientSort>(initialSort);
  useUrlState(query.trim(), filter, sort);

  const counts = React.useMemo(
    () => ({
      all: rows.length,
      upcoming: rows.filter((row) => row.upcomingCount > 0).length,
      packs: rows.filter((row) => row.packSessionsLeft > 0).length,
    }),
    [rows],
  );

  const visible = React.useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const filtered = rows.filter(
      (row) =>
        (filter === 'all' ||
          (filter === 'upcoming' && row.upcomingCount > 0) ||
          (filter === 'packs' && row.packSessionsLeft > 0)) &&
        matches(row, normalized),
    );
    return sortRows(filtered, sort);
  }, [rows, query, filter, sort]);

  if (rows.length === 0) return <NoClients />;

  const filters: Array<{ value: ClientFilter; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'upcoming', label: 'Coming up' },
    // Only when some client has pack sessions to use.
    ...(counts.packs > 0 ? [{ value: 'packs' as const, label: 'Pack sessions left' }] : []),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <InputGroup className="lg:max-w-sm">
          <InputGroupAddon>
            <Search className="h-4 w-4" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search clients"
            placeholder="Search name, email or phone"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label="Clear search"
                onClick={() => setQuery('')}
              >
                <X className="h-4 w-4" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>

        <div className="flex flex-wrap items-center justify-between gap-3 lg:flex-1">
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
            {filters.map((option) => (
              <Button
                key={option.value}
                type="button"
                size="sm"
                variant={filter === option.value ? 'default' : 'outline'}
                aria-pressed={filter === option.value}
                className="h-8 rounded-full"
                onClick={() => setFilter(option.value)}
              >
                {option.label}
                <span
                  className={cn(
                    'ml-1.5 tabular-nums',
                    filter === option.value ? 'opacity-80' : 'text-muted-foreground',
                  )}
                >
                  {counts[option.value]}
                </span>
              </Button>
            ))}
          </div>

          <Select value={sort} onValueChange={(value) => setSort(value as ClientSort)}>
            <SelectTrigger className="h-8 w-auto gap-2" aria-label="Sort clients">
              <span className="text-muted-foreground">Sort:</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {(Object.keys(SORT_LABELS) as ClientSort[]).map((value) => (
                <SelectItem key={value} value={value}>
                  {SORT_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center rounded-lg border border-dashed px-6 py-12 text-center">
          <Search className="mb-3 h-6 w-6 text-muted-foreground" />
          <p className="font-medium">No matching clients</p>
          <p className="mb-4 mt-1 text-sm text-muted-foreground">
            Try another name, email or phone number, or show all clients.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setQuery('');
              setFilter('all');
            }}
          >
            Clear search and filters
          </Button>
        </div>
      ) : (
        <Card className="overflow-hidden">
          <div
            aria-hidden="true"
            className="hidden grid-cols-[minmax(0,2.4fr)_minmax(0,1.5fr)_minmax(0,1fr)_4.5rem_7rem_1rem] gap-4 border-b bg-muted/40 px-4 py-2.5 text-xs font-medium text-muted-foreground md:grid"
          >
            <span>Client</span>
            <span>Next session</span>
            <span>Last session</span>
            <span className="text-right">Sessions</span>
            <span className="text-right">Client paid</span>
            <span />
          </div>
          <ul className="divide-y">
            {visible.map((row) => (
              <li key={row.id}>
                <ClientRowLink row={row} />
              </li>
            ))}
          </ul>
        </Card>
      )}

      <p className="text-xs text-muted-foreground">
        {visible.length === rows.length
          ? `${rows.length} ${rows.length === 1 ? 'client' : 'clients'}`
          : `Showing ${visible.length} of ${rows.length} clients`}
        . &ldquo;Client paid&rdquo; counts paid sessions and pack sales, as on your{' '}
        <Link href="/dashboard/earnings" className="underline underline-offset-4">
          Earnings
        </Link>{' '}
        page.
      </p>
    </div>
  );
}

function ClientAvatar({ initials }: { initials: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-eleva-primary/10 text-sm font-semibold text-eleva-primary"
    >
      {initials}
    </span>
  );
}

function PackBadge({ left }: { left: number }) {
  if (left <= 0) return null;
  return (
    <Badge variant="outline" className="shrink-0 bg-violet-50 font-normal text-violet-700">
      {left} pack {left === 1 ? 'session' : 'sessions'} left
    </Badge>
  );
}

function ClientRowLink({ row }: { row: ClientRow }) {
  const sessionsLabel = `${row.sessionsCount} ${row.sessionsCount === 1 ? 'session' : 'sessions'}`;

  return (
    <Link
      href={`/appointments/patients/${row.id}`}
      className="group block px-4 py-3 outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {/* Desktop: one row per client, aligned under the column heads. */}
      <div className="hidden grid-cols-[minmax(0,2.4fr)_minmax(0,1.5fr)_minmax(0,1fr)_4.5rem_7rem_1rem] items-center gap-4 md:grid">
        <div className="flex min-w-0 items-center gap-3">
          <ClientAvatar initials={row.initials} />
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <p className="truncate font-medium">{row.name}</p>
              <PackBadge left={row.packSessionsLeft} />
            </div>
            {row.email !== row.name && (
              <p className="truncate text-sm text-muted-foreground">{row.email}</p>
            )}
          </div>
        </div>
        <div className="min-w-0 text-sm">
          {row.next ? (
            <>
              <p className="truncate font-medium">{row.next.label}</p>
              {row.next.relative && (
                <p className="text-xs text-eleva-primary">{row.next.relative}</p>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">None booked</span>
          )}
        </div>
        <p className="truncate text-sm text-muted-foreground">{row.lastLabel ?? '—'}</p>
        <p className="text-right text-sm tabular-nums">{row.sessionsCount}</p>
        <p className="text-right text-sm font-medium tabular-nums">{row.clientPaidLabel}</p>
        <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </div>

      {/* Mobile: a compact card. */}
      <div className="flex items-start gap-3 md:hidden">
        <ClientAvatar initials={row.initials} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate font-medium">{row.name}</p>
            <p className="shrink-0 text-sm font-medium tabular-nums">{row.clientPaidLabel}</p>
          </div>
          {row.email !== row.name && (
            <p className="truncate text-sm text-muted-foreground">{row.email}</p>
          )}
          <p className="mt-1.5 text-sm">
            {row.next ? (
              <>
                <span className="font-medium">Next: {row.next.label}</span>
                {row.next.relative && (
                  <span className="whitespace-nowrap text-eleva-primary">
                    {' '}
                    · {row.next.relative}
                  </span>
                )}
              </>
            ) : (
              <span className="text-muted-foreground">
                {row.lastLabel ? `Last: ${row.lastLabel}` : 'No sessions yet'}
              </span>
            )}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{sessionsLabel}</span>
            <PackBadge left={row.packSessionsLeft} />
          </div>
        </div>
        <ChevronRight className="mt-3 h-4 w-4 shrink-0 text-muted-foreground" />
      </div>
    </Link>
  );
}

function NoClients() {
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed px-6 py-14 text-center">
      <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-eleva-primary/10">
        <Users className="h-8 w-8 text-eleva-primary" />
      </span>
      <h2 className="text-lg font-medium">No clients yet</h2>
      <p className="mb-6 mt-1 max-w-sm text-sm text-muted-foreground">
        When someone books a session or buys a pack, they appear here. Share an event to start
        getting bookings.
      </p>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button asChild>
          <Link href="/booking/events/new">
            <PlusCircle className="mr-2 h-4 w-4" />
            Create an event
          </Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/booking/schedule">
            <CalendarClock className="mr-2 h-4 w-4" />
            Set up your schedule
          </Link>
        </Button>
      </div>
    </div>
  );
}
