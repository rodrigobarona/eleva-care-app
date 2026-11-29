'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getIntlLocale } from '@/lib/i18n/utils';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useTransition } from 'react';

/** "janeiro" → "Janeiro" (some languages write month names in lowercase). */
function capitalizeFirst(value: string) {
  return value.charAt(0).toLocaleUpperCase() + value.slice(1);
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
  const [isPending, startTransition] = useTransition();
  const t = useTranslations('earnings.filters');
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
      <Select
        value={selectedYear.toString()}
        onValueChange={(value) => updateFilters('year', value)}
      >
        <SelectTrigger
          className="h-8 w-[100px] text-xs"
          aria-label={t('yearLabel')}
          disabled={isPending}
        >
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
        <SelectTrigger
          className="h-8 w-[140px] text-xs"
          aria-label={t('monthLabel')}
          disabled={isPending}
        >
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
