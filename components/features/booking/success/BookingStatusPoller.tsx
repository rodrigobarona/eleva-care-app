'use client';

import { Button } from '@/components/ui/button';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';

const MAX_POLL_MS = 90_000;
const FIRST_DELAY_MS = 2_000;
const MAX_DELAY_MS = 10_000;

/**
 * Re-renders the success page (router.refresh) with backoff until the server
 * shows the final state. After 90 s it stops and says so, with a button to
 * check again, instead of promising a refresh that never comes.
 */
export function BookingStatusPoller({
  waitingText,
  slowText,
  checkAgainLabel,
}: {
  waitingText: string;
  slowText: string;
  checkAgainLabel: string;
}) {
  const router = useRouter();
  const [timedOut, setTimedOut] = useState(false);
  const [round, setRound] = useState(0);
  const [isChecking, startChecking] = useTransition();

  useEffect(() => {
    const startedAt = Date.now();
    let delay = FIRST_DELAY_MS;
    let timer: ReturnType<typeof setTimeout>;

    const poll = () => {
      if (Date.now() - startedAt >= MAX_POLL_MS) {
        setTimedOut(true);
        return;
      }
      router.refresh();
      delay = Math.min(delay * 1.5, MAX_DELAY_MS);
      timer = setTimeout(poll, delay);
    };

    timer = setTimeout(poll, delay);
    return () => clearTimeout(timer);
  }, [router, round]);

  if (!timedOut) {
    return (
      <p role="status" className="text-sm text-eleva-neutral-900/60">
        {waitingText}
      </p>
    );
  }

  return (
    <div role="status" className="space-y-3">
      <p className="text-sm text-eleva-neutral-900/70">{slowText}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        loading={isChecking}
        onClick={() => {
          setTimedOut(false);
          setRound((value) => value + 1);
          startChecking(() => router.refresh());
        }}
      >
        {checkAgainLabel}
      </Button>
    </div>
  );
}
