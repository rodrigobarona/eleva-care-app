import { StatusBadge, type StatusTone } from '@/components/shared/page';
import type { EarningsStatusGroup } from '@/server/earnings';

const STATUS_TONES: Record<EarningsStatusGroup, StatusTone> = {
  awaiting_payment: 'warning',
  scheduled: 'neutral',
  available: 'info',
  on_the_way: 'info',
  paid_out: 'success',
  refunded: 'neutral',
  issue: 'danger',
  sale: 'info',
};

type EarningsStatusBadgeProps = {
  statusGroup: EarningsStatusGroup;
  label: string;
};

/** Where a session's or pack sale's money is, as a status pill. */
export function EarningsStatusBadge({ statusGroup, label }: EarningsStatusBadgeProps) {
  return (
    <StatusBadge tone={STATUS_TONES[statusGroup]} dot={statusGroup === 'on_the_way'}>
      {label}
    </StatusBadge>
  );
}
