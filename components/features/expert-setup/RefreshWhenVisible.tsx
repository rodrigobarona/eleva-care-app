'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Re-reads the page's server data when the tab becomes visible again, e.g.
 * after finishing a step (Stripe, Google) in another tab.
 */
export function RefreshWhenVisible() {
  const router = useRouter();

  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden) router.refresh();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [router]);

  return null;
}
