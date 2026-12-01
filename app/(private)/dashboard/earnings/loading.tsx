import {
  EarningsBucketsSkeleton,
  EarningsListSkeleton,
  NextPaymentSkeleton,
} from '@/components/features/earnings/EarningsSections';
import { PageContainer, PageHeaderSkeleton, TabsSkeleton } from '@/components/shared/page';

/** The earnings page's shape while it loads: next payment, the period total, tabs. */
export default function EarningsLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton withAction />
      <NextPaymentSkeleton />
      <EarningsBucketsSkeleton />
      <div className="space-y-6">
        <TabsSkeleton count={4} />
        <EarningsListSkeleton />
      </div>
    </PageContainer>
  );
}
