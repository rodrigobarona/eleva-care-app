import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

type PageContainerProps = {
  children: ReactNode;
  /** `narrow` for single-column forms and onboarding; `default` for everything else. */
  width?: 'default' | 'narrow';
  className?: string;
};

/**
 * The one width rule for expert-app pages. The private layout already pads
 * the content area, so pages add no `container`, horizontal padding or top
 * margin of their own.
 */
export function PageContainer({ children, width = 'default', className }: PageContainerProps) {
  return (
    <div
      className={cn(
        'mx-auto w-full space-y-8 pb-16',
        width === 'narrow' ? 'max-w-3xl' : 'max-w-6xl',
        className,
      )}
    >
      {children}
    </div>
  );
}
