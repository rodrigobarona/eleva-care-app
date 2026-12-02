/**
 * Sentry Edge Configuration for Better Stack Error Tracking
 *
 * This file configures Sentry SDK for edge runtime error tracking using Better Stack.
 * Captures errors from middleware and edge functions.
 *
 * @see https://docs.sentry.io/platforms/javascript/guides/nextjs/
 * @see https://betterstack.com/docs/errors/collecting-errors/sentry-sdk/
 */
import * as Sentry from '@sentry/nextjs';

import { ENV_CONFIG } from './config/env';
import { scrubMyPacksToken } from './lib/monitoring/scrub-my-packs-token';

/**
 * Initialize Sentry for edge runtime error tracking
 *
 * Configuration options:
 * - dsn: Better Stack ingestion endpoint (Sentry-compatible)
 * - environment: Current environment (development/staging/production)
 * - release: Git commit SHA for release tracking (from Vercel)
 * - tracesSampleRate: Percentage of transactions to capture for performance monitoring
 * - beforeSend: Hook to filter or modify events before sending
 */
Sentry.init({
  // Better Stack DSN (Sentry-compatible endpoint)
  dsn: ENV_CONFIG.NEXT_PUBLIC_SENTRY_DSN,

  // Environment and release tracking
  environment: ENV_CONFIG.SENTRY_ENVIRONMENT,
  release: ENV_CONFIG.SENTRY_RELEASE,

  // Performance Monitoring
  // Edge functions are typically fast and low-volume, so we can sample more
  // Production: 2% of server transactions. Each sampled transaction adds span
  // creation and serialization CPU to the function, which Vercel bills as Fluid
  // Active CPU. Errors are still captured at 100% (sampling only affects tracing).
  // Override with SENTRY_TRACES_SAMPLE_RATE (e.g. 0.1) while investigating performance.
  tracesSampleRate:
    ENV_CONFIG.NODE_ENV === 'production'
      ? parseSampleRate(process.env.SENTRY_TRACES_SAMPLE_RATE, 0.02)
      : 1.0,

  // Additional configuration options
  debug: ENV_CONFIG.NODE_ENV === 'development',
  enabled: ENV_CONFIG.NODE_ENV !== 'test',

  // Configure how errors are sent
  beforeSend(event, hint) {
    const error = hint.originalException;

    // Don't send errors in test environment
    if (ENV_CONFIG.NODE_ENV === 'test') {
      return null;
    }

    // Filter out known non-critical errors
    if (error instanceof Error) {
      // Ignore expected middleware redirects
      if (error.message.includes('NEXT_REDIRECT')) {
        return null;
      }
    }

    // Add edge-specific context
    event.tags = {
      ...event.tags,
      runtime: 'edge',
    };

    return scrubMyPacksToken(event);
  },

  // Ignore specific errors
  ignoreErrors: [
    // Expected Next.js redirects
    'NEXT_REDIRECT',
    'NEXT_NOT_FOUND',
    // Middleware-specific errors
    'Middleware redirect',
  ],
});

/** Parse a 0..1 sample rate from env; blank or invalid values fall back to the default. */
function parseSampleRate(value: string | undefined, fallback: number): number {
  const rate = value?.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : fallback;
}
