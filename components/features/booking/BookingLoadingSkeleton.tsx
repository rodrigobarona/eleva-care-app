import { Skeleton } from '@/components/ui/skeleton';
import { useTranslations } from 'next-intl';

const WEEKDAYS = 7;
const CALENDAR_WEEKS = 6; // The booking calendar renders with `fixedWeeks`.
const TIME_SLOTS = 6;

/**
 * Loading state for the booking page. Mirrors MeetingForm step 1 (step
 * indicator, then BookingLayout's expert/event column, calendar and time
 * slots) with the same widths and borders, so nothing jumps when it loads.
 *
 * Used by the route's loading.tsx, the availability Suspense boundary in
 * [eventSlug]/page.tsx and MeetingForm's own Suspense fallback.
 */
export function BookingLoadingSkeleton() {
  const t = useTranslations('BookingPage');

  return (
    <div role="status" aria-busy="true" className="space-y-6">
      <span className="sr-only">{t('loading')}</span>

      {/* Step indicator */}
      <div className="mb-6 flex w-full flex-wrap items-center justify-center gap-4">
        {['w-32', 'w-28', 'w-20'].map((labelWidth, index) => (
          <div key={labelWidth} className="flex items-center gap-4">
            {index > 0 && <div className="mx-1 h-0.5 w-4 bg-muted md:mx-2 md:w-6" />}
            <div className="flex items-center gap-2">
              <Skeleton className="h-8 w-8 rounded-full" />
              <Skeleton className={`h-4 ${labelWidth}`} />
            </div>
          </div>
        ))}
      </div>

      <div className="grid h-full grid-cols-1 gap-0 overflow-hidden rounded-lg border md:grid-flow-col md:grid-cols-[300px,1fr,300px] md:border-none">
        {/* Expert and event */}
        <div className="flex h-full flex-col space-y-6 p-6 pr-0 md:rounded-l-lg md:border md:border-r-0">
          <div className="flex items-center space-x-4">
            <Skeleton className="h-10 w-10 rounded-full" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-20" />
            </div>
          </div>
          <Skeleton className="h-8 w-3/4" />
          <div className="space-y-4 pt-3">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-6 w-44" />
          </div>
        </div>

        {/* Calendar */}
        <div className="border-t p-2 md:border md:border-x-0">
          <div className="p-3">
            <div className="mb-4 flex items-center justify-between pt-1">
              <Skeleton className="h-7 w-36" />
              <div className="flex gap-2">
                <Skeleton className="h-9 w-9" />
                <Skeleton className="h-9 w-9" />
              </div>
            </div>
            <div className="flex">
              {Array.from({ length: WEEKDAYS }).map((_, i) => (
                <div key={`weekday-${i}`} className="flex h-6 w-14 justify-center">
                  <Skeleton className="h-3 w-6" />
                </div>
              ))}
            </div>
            <div className="mt-4">
              {Array.from({ length: CALENDAR_WEEKS }).map((_, week) => (
                <div key={`week-${week}`} className="flex">
                  {Array.from({ length: WEEKDAYS }).map((_, day) => (
                    <div key={`day-${week}-${day}`} className="h-14 w-14 p-2">
                      <Skeleton className="h-full w-full" />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Time slots */}
        <div className="border-t p-4 md:rounded-r-lg md:border md:border-l-0 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-9 w-28 rounded-full" />
          </div>
          <div className="grid gap-2">
            {Array.from({ length: TIME_SLOTS }).map((_, i) => (
              <Skeleton key={`slot-${i}`} className="h-12 w-full" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The booking skeleton inside the same wrapper the booking page uses, for the
 * route-level loading.tsx.
 */
export function CenteredBookingLoadingSkeleton() {
  return (
    <div className="mx-auto mt-10 flex max-w-5xl flex-col items-center justify-center p-4 md:mt-0 md:h-dvh md:p-6">
      <div className="pt-8">
        <BookingLoadingSkeleton />
      </div>
    </div>
  );
}
