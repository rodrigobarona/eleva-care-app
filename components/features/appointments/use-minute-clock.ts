'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * One clock for the whole page: a single interval ticks every minute while at
 * least one component listens, instead of one timer per card.
 */
let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  // React re-reads the snapshot right after subscribing, so this shows at once.
  now = Date.now();
  if (!timer) {
    timer = setInterval(() => {
      now = Date.now();
      for (const notify of listeners) notify();
    }, 60_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

const getSnapshot = () => now;

/** The current time in ms, updated every minute. `serverNow` is used while hydrating. */
export function useMinuteClock(serverNow: number) {
  const getServerSnapshot = useCallback(() => serverNow, [serverNow]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
