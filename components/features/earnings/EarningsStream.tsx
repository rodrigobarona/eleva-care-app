import type { ExpertEarningsDashboardData } from '@/server/earnings';
import { type ReactNode, Suspense } from 'react';

/**
 * Streaming helpers for the earnings page (server components). The page
 * starts loading once (`loadExpertEarningsDashboard`) and gets two promises:
 * the database view, ready first, and the live view refined with Stripe.
 */

type EarningsPromise = Promise<ExpertEarningsDashboardData>;
type Render = (data: ExpertEarningsDashboardData) => ReactNode;

/** Renders once the given view of the data is ready. */
export async function EarningsData({ data, render }: { data: EarningsPromise; render: Render }) {
  return render(await data);
}

/**
 * Renders from the database first, then again with the live Stripe data.
 * Both use the same rules, so the figures usually don't change; when Stripe
 * knows better (a payout arrived or failed), the live figures replace them.
 */
export async function DatabaseThenLive({
  database,
  live,
  render,
}: {
  database: EarningsPromise;
  live: EarningsPromise;
  render: Render;
}) {
  const data = await database;
  return (
    <Suspense fallback={render(data)}>
      <EarningsData data={live} render={render} />
    </Suspense>
  );
}
