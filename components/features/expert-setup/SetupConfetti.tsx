'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

// Only needed once setup is complete: keep it out of the page bundle.
const ReactConfetti = dynamic(() => import('react-confetti'), { ssr: false });

const CONFETTI_MS = 8000;

/**
 * Celebrates a finished setup once per visit to the page: refreshes (tab
 * focus, publishing) keep the component mounted, so it doesn't replay.
 */
export function SetupConfetti({ active }: { active: boolean }) {
  const [finished, setFinished] = useState(false);
  const show = active && !finished;

  useEffect(() => {
    if (!show) return;
    const timer = setTimeout(() => setFinished(true), CONFETTI_MS);
    return () => clearTimeout(timer);
  }, [show]);

  if (!show) return null;

  return (
    <ReactConfetti
      recycle={false}
      numberOfPieces={500}
      wind={0.01}
      gravity={0.3}
      initialVelocityY={20}
      tweenDuration={100}
    />
  );
}
