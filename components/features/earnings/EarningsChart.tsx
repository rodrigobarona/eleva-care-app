'use client';

import { EmptyState } from '@/components/shared/page';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { getIntlLocale } from '@/lib/i18n/utils';
import { formatCurrency } from '@/lib/utils/formatters';
import type { EarningsMonthlySeriesItem } from '@/server/earnings';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';

type EarningsChartProps = {
  data: EarningsMonthlySeriesItem[];
  currency: string;
  year: number;
};

const SERIES = ['paidOutAmount', 'upcomingAmount', 'packNetAmount'] as const;

export function EarningsChart({ data, currency, year }: EarningsChartProps) {
  const t = useTranslations('earnings.activity');
  const locale = getIntlLocale(useLocale());

  const chartConfig = useMemo(
    () =>
      ({
        // Theme tokens: in the bank (success), still coming (lighter), packs (primary).
        paidOutAmount: { label: t('chartInBank'), color: 'rgb(var(--eleva-success))' },
        upcomingAmount: { label: t('chartComing'), color: 'rgb(var(--eleva-success) / 0.35)' },
        packNetAmount: { label: t('chartPacks'), color: 'rgb(var(--eleva-primary))' },
      }) satisfies ChartConfig,
    [t],
  );

  const chartData = useMemo(() => {
    const monthFormatter = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
    return data.map((item) => ({
      ...item,
      label: monthFormatter.format(new Date(Date.UTC(year, item.month - 1, 1))),
    }));
  }, [data, locale, year]);

  const hasData = data.some((item) => item.netAmount > 0);

  if (!hasData) {
    return <EmptyState variant="inline" title={t('chartEmpty')} className="py-12" />;
  }

  const axisFormatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  });

  return (
    <ChartContainer config={chartConfig} className="h-[280px] w-full">
      <BarChart
        accessibilityLayer
        data={chartData}
        margin={{ top: 8, right: 8, bottom: 0, left: -8 }}
      >
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={12} />
        <YAxis
          tickLine={false}
          axisLine={false}
          fontSize={11}
          width={56}
          tickFormatter={(value: number) => (value > 0 ? axisFormatter.format(value / 100) : '')}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              className="min-w-[180px]"
              labelFormatter={(label) => `${label} ${year}`}
              formatter={(value, name) => [
                <span key={String(name)} className="tabular-nums">
                  {formatCurrency(Number(value), currency, locale)}
                </span>,
                chartConfig[name as (typeof SERIES)[number]]?.label ?? String(name),
              ]}
            />
          }
        />
        {SERIES.map((series, index) => (
          <Bar
            key={series}
            dataKey={series}
            stackId="earnings"
            fill={`var(--color-${series})`}
            radius={index === SERIES.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
          />
        ))}
      </BarChart>
    </ChartContainer>
  );
}
