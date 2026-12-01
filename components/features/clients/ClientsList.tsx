'use client';

import { EmptyState, Panel, StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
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
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import React from 'react';

import {
  CLIENT_SORTS,
  type ClientFilter,
  type ClientRow,
  type ClientSort,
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

const COLUMNS = 'grid-cols-[minmax(0,2.4fr)_minmax(0,1.5fr)_minmax(0,1fr)_4.5rem_7rem_1rem] gap-4';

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
  const t = useTranslations('app.clients');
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

  const filters: ClientFilter[] = [
    'all',
    'upcoming',
    // Only when some client has pack sessions to use.
    ...(counts.packs > 0 ? (['packs'] as const) : []),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <InputGroup className="lg:max-w-sm">
          <InputGroupAddon>
            <Search className="size-4" aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={t('search.label')}
            placeholder={t('search.placeholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label={t('search.clear')}
                onClick={() => setQuery('')}
              >
                <X className="size-4" aria-hidden />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>

        <div className="flex flex-wrap items-center justify-between gap-3 lg:flex-1">
          <div role="group" aria-label={t('filters.label')} className="flex flex-wrap gap-1.5">
            {filters.map((option) => {
              const active = filter === option;
              return (
                <Button
                  key={option}
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-pressed={active}
                  className={cn(
                    'h-8 rounded-full border-eleva-neutral-200',
                    active &&
                      'border-eleva-primary bg-eleva-primary text-white hover:bg-eleva-primary/90 hover:text-white',
                  )}
                  onClick={() => setFilter(option)}
                >
                  {t(`filters.${option}`)}
                  <span
                    className={cn(
                      'tabular-nums',
                      active ? 'text-white/80' : 'text-eleva-neutral-900/50',
                    )}
                  >
                    {counts[option]}
                  </span>
                </Button>
              );
            })}
          </div>

          <Select value={sort} onValueChange={(value) => setSort(value as ClientSort)}>
            <SelectTrigger className="h-8 w-auto gap-2" aria-label={t('sort.ariaLabel')}>
              <span className="text-eleva-neutral-900/60">{t('sort.label')}</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {CLIENT_SORTS.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`sort.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={Search}
          title={t('noMatch.title')}
          description={t('noMatch.description')}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
            >
              {t('noMatch.clear')}
            </Button>
          }
        />
      ) : (
        <Panel variant="list" className="overflow-hidden">
          <div
            aria-hidden="true"
            className={cn(
              'hidden bg-eleva-neutral-100 px-4 py-2.5 text-xs font-medium text-eleva-neutral-900/60 md:grid',
              COLUMNS,
            )}
          >
            <span>{t('columns.client')}</span>
            <span>{t('columns.next')}</span>
            <span>{t('columns.last')}</span>
            <span className="text-right">{t('columns.sessions')}</span>
            <span className="text-right">{t('columns.clientPaid')}</span>
            <span />
          </div>
          <ul className="divide-y divide-eleva-neutral-200">
            {visible.map((row) => (
              <li key={row.id}>
                <ClientRowLink row={row} />
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <p className="text-xs text-eleva-neutral-900/60">
        {visible.length === rows.length
          ? t('footer.count', { count: rows.length })
          : t('footer.showing', { shown: visible.length, total: rows.length })}{' '}
        {t.rich('footer.clientPaid', {
          link: (chunks) => (
            <Link
              href="/dashboard/earnings"
              className="underline underline-offset-4 hover:text-eleva-primary"
            >
              {chunks}
            </Link>
          ),
        })}
      </p>
    </div>
  );
}

function ClientAvatar({ initials }: { initials: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-eleva-primary/10 text-sm font-semibold text-eleva-primary"
    >
      {initials}
    </span>
  );
}

function PackBadge({ left }: { left: number }) {
  const t = useTranslations('app.clients');
  if (left <= 0) return null;
  return <StatusBadge tone="info">{t('packSessionsLeft', { count: left })}</StatusBadge>;
}

function ClientRowLink({ row }: { row: ClientRow }) {
  const t = useTranslations('app.clients');

  return (
    <Link
      href={`/appointments/patients/${row.id}`}
      className="group block px-4 py-3 outline-none transition-colors hover:bg-eleva-neutral-50 focus-visible:bg-eleva-neutral-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-eleva-primary/40"
    >
      {/* Desktop: one row per client, aligned under the column heads. */}
      <div className={cn('hidden items-center md:grid', COLUMNS)}>
        <div className="flex min-w-0 items-center gap-3">
          <ClientAvatar initials={row.initials} />
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <p className="truncate font-medium text-eleva-neutral-900">{row.name}</p>
              <PackBadge left={row.packSessionsLeft} />
            </div>
            {row.email !== row.name && (
              <p className="truncate text-sm text-eleva-neutral-900/60">{row.email}</p>
            )}
          </div>
        </div>
        <div className="min-w-0 text-sm">
          {row.next ? (
            <>
              <p className="truncate font-medium text-eleva-neutral-900">{row.next.label}</p>
              {row.next.relative && (
                <p className="text-xs text-eleva-primary">{row.next.relative}</p>
              )}
            </>
          ) : (
            <span className="text-eleva-neutral-900/60">{t('noneBooked')}</span>
          )}
        </div>
        <p className="truncate text-sm text-eleva-neutral-900/60">{row.lastLabel ?? '—'}</p>
        <p className="text-right text-sm tabular-nums text-eleva-neutral-900">
          {row.sessionsCount}
        </p>
        <p className="text-right text-sm font-medium tabular-nums text-eleva-neutral-900">
          {row.clientPaidLabel}
        </p>
        <ChevronRight
          className="size-4 text-eleva-neutral-900/40 transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </div>

      {/* Mobile: a compact card. */}
      <div className="flex items-start gap-3 md:hidden">
        <ClientAvatar initials={row.initials} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate font-medium text-eleva-neutral-900">{row.name}</p>
            <p className="shrink-0 text-sm font-medium tabular-nums text-eleva-neutral-900">
              {row.clientPaidLabel}
            </p>
          </div>
          {row.email !== row.name && (
            <p className="truncate text-sm text-eleva-neutral-900/60">{row.email}</p>
          )}
          <p className="mt-1.5 text-sm">
            {row.next ? (
              <>
                <span className="font-medium text-eleva-neutral-900">
                  {t('nextLabel', { date: row.next.label })}
                </span>
                {row.next.relative && (
                  <span className="whitespace-nowrap text-eleva-primary">
                    {' '}
                    · {row.next.relative}
                  </span>
                )}
              </>
            ) : (
              <span className="text-eleva-neutral-900/60">
                {row.lastLabel ? t('lastLabel', { date: row.lastLabel }) : t('noSessionsYet')}
              </span>
            )}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-eleva-neutral-900/60">
            <span>{t('sessionsCount', { count: row.sessionsCount })}</span>
            <PackBadge left={row.packSessionsLeft} />
          </div>
        </div>
        <ChevronRight className="mt-3 size-4 shrink-0 text-eleva-neutral-900/40" aria-hidden />
      </div>
    </Link>
  );
}

function NoClients() {
  const t = useTranslations('app.clients.empty');
  return (
    <EmptyState
      icon={Users}
      title={t('title')}
      description={t('description')}
      action={
        <>
          <Button asChild>
            <Link href="/booking/events/new">
              <PlusCircle aria-hidden />
              {t('createEvent')}
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/booking/schedule">
              <CalendarClock aria-hidden />
              {t('setUpSchedule')}
            </Link>
          </Button>
        </>
      }
    />
  );
}
