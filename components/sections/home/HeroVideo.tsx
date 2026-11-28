'use client';

import { VideoPlayer } from '@/components/shared/media/VideoPlayer';
import { useEffect, useState } from 'react';

interface NetworkInformationLike {
  saveData?: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

// Phones and tablets: lighter 960px encode.
const HERO_VIDEO_SOURCES_COMPACT = [
  { src: '/img/videos/eleva-care-intro-banner-960.webm', type: 'video/webm' },
  { src: '/img/videos/eleva-care-intro-banner-960.mp4', type: 'video/mp4' },
];

// Desktop: original full-quality 720p file; mp4 kept as fallback for browsers
// without VP9 webm.
const HERO_VIDEO_SOURCES_DESKTOP = [
  { src: '/img/videos/eleva-care-intro-banner.webm', type: 'video/webm' },
  { src: '/img/videos/eleva-care-intro-banner-960.mp4', type: 'video/mp4' },
];

const DESKTOP_QUERY = '(min-width: 1024px)';

/**
 * Background loop for the home hero.
 *
 * Renders nothing on the server and on the first client render (so SSR markup
 * and hydration are stable); the next/image poster underneath is the LCP
 * element. After mount it only mounts the <video> when the visitor does not
 * prefer reduced motion and has not enabled Data Saver. Desktop (>=1024px)
 * gets the original full-quality file; smaller screens get the 960px encode. No `poster` attribute:
 * the transparent video sits on top of the already-loaded next/image poster, so
 * the poster is fetched once.
 */
export function HeroVideo({ className }: { className?: string }) {
  // null until mounted; then the sources to play (or null when skipped).
  const [sources, setSources] = useState<typeof HERO_VIDEO_SOURCES_DESKTOP | null>(null);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const connection = (navigator as Navigator & { connection?: NetworkInformationLike })
      .connection;

    // Desktop vs compact is decided once at mount so the video does not reload
    // on window resize.
    const desktop = window.matchMedia(DESKTOP_QUERY).matches;
    const update = () =>
      setSources(
        reducedMotion.matches || connection?.saveData
          ? null
          : desktop
            ? HERO_VIDEO_SOURCES_DESKTOP
            : HERO_VIDEO_SOURCES_COMPACT,
      );
    update();

    reducedMotion.addEventListener('change', update);
    connection?.addEventListener?.('change', update);
    return () => {
      reducedMotion.removeEventListener('change', update);
      connection?.removeEventListener?.('change', update);
    };
  }, []);

  if (!sources) return null;

  return (
    <VideoPlayer
      sources={sources}
      width={1920}
      height={1080}
      playsInline
      autoPlay
      muted
      loop
      controls={false}
      preload="auto"
      className={className}
    />
  );
}

export default HeroVideo;
