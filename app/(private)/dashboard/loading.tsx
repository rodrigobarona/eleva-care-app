import {
  AgendaCardSkeleton,
  MonthCardSkeleton,
} from '@/components/features/dashboard/ExpertDashboard';
import { PageContainer, PageHeaderSkeleton } from '@/components/shared/page';

/** The dashboard's shape while it loads: greeting, today's agenda and the month. */
export default function DashboardLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton withAction />
      <div className="grid items-start gap-8 lg:grid-cols-3">
        <AgendaCardSkeleton />
        <MonthCardSkeleton />
      </div>
    </PageContainer>
  );
}
