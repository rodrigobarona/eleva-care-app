'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getIntlLocale } from '@/lib/i18n/utils';
import { cn } from '@/lib/utils';
import { Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  createContext,
  type ReactNode,
  type TransitionStartFunction,
  useContext,
  useMemo,
  useTransition,
} from 'react';

/** "janeiro" → "Janeiro" (some languages write month names in lowercase). */
function capitalizeFirst(value: string) {
  return value.charAt(0).toLocaleUpperCase() + value.slice(1);
}

type PendingState = { isPending: boolean; startTransition: TransitionStartFunction };

const FiltersPendingContext = createContext<PendingState | null>(null);

/**
 * Shares the filters' pending state with the page, so the figures dim while
 * a new period loads (see `EarningsPendingArea`).
 */
export function EarningsFiltersProvider({ children }: { children: ReactNode }) {
  const [isPending, startTransition] = useTransition();
  const value = useMemo(() => ({ isPending, startTransition }), [isPending, startTransition]);
  return <FiltersPendingContext.Provider value={value}>{children}</FiltersPendingContext.Provider>;
}

/** The part of the page that belongs to the selected period; dimmed while it changes. */
export function EarningsPendingArea({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const isPending = useContext(FiltersPendingContext)?.isPending ?? false;
  return (
    <div
      aria-busy={isPending || undefined}
      className={cn(
        'transition-opacity duration-200',
        isPending && 'pointer-events-none opacity-50',
        className,
      )}
    >
      {children}
    </div>
  );
}

type EarningsFiltersProps = {
  selectedYear: number;
  selectedMonth: number | null;
  availableYears: number[];
};

export function EarningsFilters({
  selectedYear,
  selectedMonth,
  availableYears,
}: EarningsFiltersProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const shared = useContext(FiltersPendingContext);
  const [localPending, startLocalTransition] = useTransition();
  const isPending = shared?.isPending ?? localPending;
  const startTransition = shared?.startTransition ?? startLocalTransition;
  const t = useTranslations('earnings.filters');
  const tCommon = useTranslations('app.common');
  const locale = useLocale();
  const months = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(getIntlLocale(locale), {
      month: 'long',
      timeZone: 'UTC',
    });
    return Array.from({ length: 12 }, (_, index) => ({
      value: String(index + 1),
      label: capitalizeFirst(formatter.format(new Date(Date.UTC(2024, index, 1)))),
    }));
  }, [locale]);

  const updateFilters = (key: 'year' | 'month', value: string) => {
    const nextParams = new URLSearchParams(searchParams.toString());

    if (key === 'month' && value === 'all') {
      nextParams.delete('month');
    } else {
      nextParams.set(key, value);
    }

    startTransition(() => {
      router.push(`${pathname}?${nextParams.toString()}`);
    });
  };

  return (
    <div className="flex items-center gap-2">
      {isPending ? (
        <Loader2
          className="size-4 animate-spin text-eleva-neutral-900/50"
          role="status"
          aria-label={tCommon('loading')}
        />
      ) : null}
      <Select
        value={selectedYear.toString()}
        onValueChange={(value) => updateFilters('year', value)}
      >
        <SelectTrigger className="h-9 w-[100px]" aria-label={t('yearLabel')} disabled={isPending}>
          <SelectValue placeholder={t('year')} />
        </SelectTrigger>
        <SelectContent>
          {availableYears.map((year) => (
            <SelectItem key={year} value={year.toString()}>
              {year}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={selectedMonth?.toString() ?? 'all'}
        onValueChange={(value) => updateFilters('month', value)}
      >
        <SelectTrigger className="h-9 w-[150px]" aria-label={t('monthLabel')} disabled={isPending}>
          <SelectValue placeholder={t('allMonths')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('allMonths')}</SelectItem>
          {months.map((month) => (
            <SelectItem key={month.value} value={month.value}>
              {month.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
