'use client';

import { EmptyState } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatCurrency } from '@/lib/utils';
import type { PaymentTransferList } from '@/server/admin/payment-transfers';
import { ChevronLeft, ChevronRight, Eye, Filter, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTransition } from 'react';

import { TransferStatusBadge, useDateTimeFormatter } from './transfer-status';

const FILTER_STATUSES = ['PENDING', 'APPROVED', 'COMPLETED', 'FAILED'] as const;

export function PaymentTransfersClient({ data }: { data: PaymentTransferList }) {
  const t = useTranslations('app.admin.payments');
  const { intlLocale, formatDateTime } = useDateTimeFormatter();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isRefreshing, startRefresh] = useTransition();

  const currentPage = Number(searchParams.get('page') || '1');
  const limit = Number(searchParams.get('limit') || '10');
  const currentStatus = searchParams.get('status') || 'all';
  const expertId = searchParams.get('expertId') || '';
  const startDate = searchParams.get('startDate') || '';
  const endDate = searchParams.get('endDate') || '';

  // Counts for the transfers on this page.
  const statusCounts = {
    pending: data.data.filter((transfer) => transfer.status === 'PENDING').length,
    approved: data.data.filter((transfer) => transfer.status === 'APPROVED').length,
    completed: data.data.filter((transfer) => transfer.status === 'COMPLETED').length,
    failed: data.data.filter((transfer) => transfer.status === 'FAILED').length,
  };

  const createQueryString = (params: Record<string, string>) => {
    const newParams = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(params)) {
      if (value) {
        newParams.set(key, value);
      } else {
        newParams.delete(key);
      }
    }
    return newParams.toString();
  };

  const handlePageChange = (page: number) => {
    router.push(`?${createQueryString({ page: page.toString() })}`);
  };

  const handleStatusChange = (status: string) => {
    const statusParam = status === 'all' ? '' : status;
    router.push(`?${createQueryString({ status: statusParam, page: '1' })}`);
  };

  const handleExpertIdChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    router.push(`?${createQueryString({ expertId: event.target.value, page: '1' })}`);
  };

  const handleDateChange = (field: 'startDate' | 'endDate', value: string) => {
    router.push(`?${createQueryString({ [field]: value, page: '1' })}`);
  };

  const handleLimitChange = (value: string) => {
    router.push(`?${createQueryString({ limit: value, page: '1' })}`);
  };

  const handleClearFilters = () => {
    router.push('/admin/payments');
  };

  const { total, totalPages } = data.pagination;
  const from = Math.min((currentPage - 1) * limit + 1, total);
  const to = Math.min(currentPage * limit, total);

  return (
    <div className="space-y-6">
      {/* Summary */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {(['pending', 'approved', 'completed', 'failed'] as const).map((key) => (
          <div key={key} className="rounded-lg border border-eleva-neutral-200 bg-white p-4">
            <p className="text-sm font-medium text-eleva-neutral-900/60">{t(`summary.${key}`)}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-eleva-neutral-900">
              {statusCounts[key]}
            </p>
            <p className="mt-1 text-xs text-eleva-neutral-900/50">{t('summary.hint')}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-col items-start gap-4 md:flex-row md:flex-wrap md:items-end">
        <div className="w-full space-y-2 md:w-auto">
          <Label htmlFor="status-filter">{t('filters.status')}</Label>
          <Select value={currentStatus} onValueChange={handleStatusChange}>
            <SelectTrigger id="status-filter" className="w-full md:w-[180px]">
              <SelectValue placeholder={t('filters.allStatuses')} />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">{t('filters.allStatuses')}</SelectItem>
                {FILTER_STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {t(`status.${status}`)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className="w-full space-y-2 md:w-auto">
          <Label htmlFor="expert-id-filter">{t('filters.expertId')}</Label>
          <Input
            id="expert-id-filter"
            placeholder={t('filters.expertIdPlaceholder')}
            value={expertId}
            onChange={handleExpertIdChange}
            className="w-full md:w-[280px]"
          />
        </div>

        <div className="w-full space-y-2 md:w-auto">
          <Label htmlFor="start-date-filter">{t('filters.startDate')}</Label>
          <Input
            id="start-date-filter"
            type="date"
            value={startDate}
            onChange={(event) => handleDateChange('startDate', event.target.value)}
            className="w-full md:w-[180px]"
          />
        </div>

        <div className="w-full space-y-2 md:w-auto">
          <Label htmlFor="end-date-filter">{t('filters.endDate')}</Label>
          <Input
            id="end-date-filter"
            type="date"
            value={endDate}
            onChange={(event) => handleDateChange('endDate', event.target.value)}
            className="w-full md:w-[180px]"
          />
        </div>

        <div className="flex gap-2 md:ml-auto">
          <Button variant="outline" onClick={handleClearFilters}>
            <Filter aria-hidden />
            {t('filters.clear')}
          </Button>
          <Button
            variant="outline"
            onClick={() => startRefresh(() => router.refresh())}
            loading={isRefreshing}
          >
            {!isRefreshing ? <RefreshCw aria-hidden /> : null}
            {t('filters.refresh')}
          </Button>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-lg border border-eleva-neutral-200 bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.id')}</TableHead>
              <TableHead>{t('columns.customer')}</TableHead>
              <TableHead>{t('columns.expert')}</TableHead>
              <TableHead>{t('columns.amount')}</TableHead>
              <TableHead>{t('columns.sessionDate')}</TableHead>
              <TableHead>{t('columns.status')}</TableHead>
              <TableHead>
                <span className="sr-only">{t('columns.actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.data.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="p-0">
                  <EmptyState variant="inline" title={t('empty')} />
                </TableCell>
              </TableRow>
            ) : (
              data.data.map((transfer) => (
                <TableRow key={transfer.id}>
                  <TableCell className="font-medium tabular-nums">{transfer.id}</TableCell>
                  <TableCell>
                    <div className="max-w-[160px]">
                      <p className="truncate font-medium">
                        {transfer.guestName || t('notAvailable')}
                      </p>
                      {transfer.serviceName ? (
                        <p className="truncate text-xs text-eleva-neutral-900/60">
                          {transfer.serviceName}
                        </p>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{transfer.expertClerkUserId}</TableCell>
                  <TableCell className="tabular-nums">
                    {formatCurrency(transfer.amount, transfer.currency, intlLocale)}
                  </TableCell>
                  <TableCell>{formatDateTime(transfer.sessionStartTime)}</TableCell>
                  <TableCell>
                    <TransferStatusBadge status={transfer.status} />
                  </TableCell>
                  <TableCell>
                    <Button size="sm" variant="ghost" asChild>
                      <Link
                        href={`/admin/payments/${transfer.id}`}
                        aria-label={t('viewLabel', { id: transfer.id })}
                      >
                        <Eye aria-hidden />
                        {t('view')}
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-eleva-neutral-900/60">{t('showing', { from, to, total })}</p>

        <div className="flex items-center gap-2">
          <Select value={limit.toString()} onValueChange={handleLimitChange}>
            <SelectTrigger className="w-[70px]" aria-label={t('perPage')}>
              <SelectValue placeholder="10" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {['5', '10', '20', '50'].map((value) => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Button
            variant="outline"
            size="icon"
            onClick={() => handlePageChange(currentPage - 1)}
            disabled={currentPage <= 1}
            aria-label={t('previousPage')}
          >
            <ChevronLeft aria-hidden />
          </Button>

          <p className="text-sm font-medium text-eleva-neutral-900">
            {t('pageOf', { page: currentPage, total: totalPages })}
          </p>

          <Button
            variant="outline"
            size="icon"
            onClick={() => handlePageChange(currentPage + 1)}
            disabled={currentPage >= totalPages}
            aria-label={t('nextPage')}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}
