import { db } from '@/drizzle/db';
import { PaymentTransferTable } from '@/drizzle/schema';
import {
  PAYMENT_TRANSFER_STATUSES,
  type PaymentTransferStatus,
} from '@/lib/constants/payment-transfers';
import { and, asc, desc, eq, gte, like, lte, sql } from 'drizzle-orm';
import 'server-only';

/**
 * Payment transfers for the admin pages and `/api/admin/payment-transfers`.
 * Callers check that the user is an admin first.
 */

export type PaymentTransfer = typeof PaymentTransferTable.$inferSelect;

export type PaymentTransferFilters = {
  status?: string;
  expertId?: string;
  startDate?: string;
  endDate?: string;
  eventId?: string;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
  page?: number;
  limit?: number;
};

export type PaymentTransferList = {
  data: PaymentTransfer[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
};

export const DEFAULT_TRANSFERS_LIMIT = 20;
export const MAX_TRANSFERS_LIMIT = 50;

export class InvalidTransferStatusError extends Error {
  constructor(status: string) {
    super(
      `Invalid status "${status}". Valid statuses are: ${PAYMENT_TRANSFER_STATUSES.join(', ')}`,
    );
    this.name = 'InvalidTransferStatusError';
  }
}

export function isPaymentTransferStatus(value: string): value is PaymentTransferStatus {
  return (PAYMENT_TRANSFER_STATUSES as readonly string[]).includes(value);
}

function sortColumn(sortBy: string | undefined) {
  switch (sortBy) {
    case 'amount':
      return PaymentTransferTable.amount;
    case 'created':
      return PaymentTransferTable.created;
    case 'status':
      return PaymentTransferTable.status;
    case 'sessionStartTime':
      return PaymentTransferTable.sessionStartTime;
    default:
      return PaymentTransferTable.scheduledTransferTime;
  }
}

/** One page of transfers matching the filters. Throws on an unknown status. */
export async function listPaymentTransfers(
  filters: PaymentTransferFilters,
): Promise<PaymentTransferList> {
  const page = filters.page && filters.page > 0 ? filters.page : 1;
  const limit = Math.min(
    filters.limit && filters.limit > 0 ? filters.limit : DEFAULT_TRANSFERS_LIMIT,
    MAX_TRANSFERS_LIMIT,
  );

  const conditions = [];

  if (filters.status) {
    if (!isPaymentTransferStatus(filters.status)) {
      throw new InvalidTransferStatusError(filters.status);
    }
    conditions.push(eq(PaymentTransferTable.status, filters.status));
  }

  if (filters.expertId) {
    conditions.push(eq(PaymentTransferTable.expertClerkUserId, filters.expertId));
  }

  if (filters.eventId) {
    conditions.push(like(PaymentTransferTable.eventId, `%${filters.eventId}%`));
  }

  if (filters.startDate) {
    const startDate = new Date(filters.startDate);
    if (!Number.isNaN(startDate.getTime())) {
      conditions.push(gte(PaymentTransferTable.scheduledTransferTime, startDate));
    }
  }

  if (filters.endDate) {
    const endDate = new Date(filters.endDate);
    if (!Number.isNaN(endDate.getTime())) {
      conditions.push(lte(PaymentTransferTable.scheduledTransferTime, endDate));
    }
  }

  const where = conditions.length ? and(...conditions) : undefined;
  const column = sortColumn(filters.sortBy);

  const [countResult, transfers] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)` })
      .from(PaymentTransferTable)
      .where(where),
    db.query.PaymentTransferTable.findMany({
      where,
      orderBy: filters.sortDirection === 'asc' ? asc(column) : desc(column),
      offset: (page - 1) * limit,
      limit,
    }),
  ]);

  // count(*) comes back as a string from Postgres.
  const total = Number(countResult[0]?.count ?? 0);

  return {
    data: transfers,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
}

/** A single transfer, or null if there's none with that id. */
export async function getPaymentTransfer(id: number): Promise<PaymentTransfer | null> {
  const transfer = await db.query.PaymentTransferTable.findFirst({
    where: eq(PaymentTransferTable.id, id),
  });
  return transfer ?? null;
}
