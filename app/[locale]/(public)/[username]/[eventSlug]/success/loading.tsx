import { Skeleton } from '@/components/ui/skeleton';

/** Same shape as the success page: hero, expert portrait, session panels. */
export default function Loading() {
  return (
    <main aria-busy="true" className="min-h-[60vh] bg-white px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-5xl">
        <div className="mb-10 flex flex-col items-center gap-4">
          <Skeleton className="size-16 rounded-full" />
          <Skeleton className="h-9 w-72 max-w-full" />
          <Skeleton className="h-5 w-96 max-w-full" />
        </div>
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
          <Skeleton className="mx-auto aspect-[28/38] w-full max-w-xs rounded-xl lg:max-w-none" />
          <div className="space-y-5 lg:col-span-2">
            <div className="space-y-4 rounded-lg border border-eleva-neutral-200 p-6">
              <Skeleton className="h-7 w-56" />
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-64" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-4 w-52" />
            </div>
            <div className="space-y-3 rounded-lg border border-eleva-neutral-200 p-6">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-10 w-full" />
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
