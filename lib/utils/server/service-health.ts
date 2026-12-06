/**
 * Service Health Check Utilities
 *
 * Provides health check functions for all external services used by Eleva Care.
 * Compatible with Better Stack status page monitoring.
 */
import { ENV_CONFIG } from '@/config/env';
import { auditDb } from '@/drizzle/auditDb';
import { db } from '@/drizzle/db';
import { qstashHealthCheck } from '@/lib/integrations/qstash/config';
import { redisManager } from '@/lib/redis/manager';
import { sql } from 'drizzle-orm';
import Stripe from 'stripe';

export interface ServiceHealthResult {
  service: string;
  status: 'healthy' | 'degraded' | 'down';
  responseTime: number;
  message: string;
  details?: Record<string, unknown>;
  error?: string;
  timestamp: string;
}

/**
 * How long a healthy database probe is reused, in seconds.
 *
 * Uptime monitors (BetterStack) call these checks every 30s-2min. Each real
 * `SELECT 1` wakes the Neon compute, and Neon only suspends after ~5 idle
 * minutes, so un-cached probes kept BOTH databases running 24/7. Reusing a
 * healthy result lets the computes scale to zero between real traffic.
 * Failures are never cached, so an outage is re-probed on every call.
 *
 * Trade-off: an outage that starts right after a healthy probe can be reported
 * as healthy until the cached result expires. Real traffic errors still reach
 * Sentry; pass `?fresh=true` to force a real probe.
 *
 * Override with DB_HEALTH_CACHE_SECONDS (an explicit 0 disables the cache;
 * an empty or invalid value keeps the default).
 */
const DB_HEALTH_CACHE_SECONDS = (() => {
  const value = process.env.DB_HEALTH_CACHE_SECONDS?.trim();
  if (!value) return 1800;
  const raw = Number(value);
  return Number.isFinite(raw) && raw >= 0 ? raw : 1800;
})();

export interface HealthCheckOptions {
  /** Skip cached results and probe the service for real. */
  fresh?: boolean;
}

/** Host of a connection string, so each database gets its own cache entry. */
function databaseHost(url: string | undefined): string {
  try {
    return url ? new URL(url).host : 'unset';
  } catch {
    return 'invalid';
  }
}

async function probeDatabase(
  service: 'neon-database' | 'audit-database',
  label: string,
  databaseUrl: string | undefined,
  run: () => Promise<unknown>,
  { fresh = false }: HealthCheckOptions = {},
): Promise<ServiceHealthResult> {
  // Keyed by deployment environment AND database host: preview and production
  // can share one Upstash Redis, and one must never vouch for the other's DB.
  const deployment = process.env.VERCEL_ENV || process.env.NODE_ENV || 'development';
  const cacheKey = `health:db:${deployment}:${service}:${databaseHost(databaseUrl)}`;

  if (DB_HEALTH_CACHE_SECONDS > 0 && !fresh) {
    try {
      const cached = await redisManager.get(cacheKey);
      if (cached) {
        const result = JSON.parse(cached) as ServiceHealthResult;
        return {
          ...result,
          message: `${result.message} (cached, last probed ${result.timestamp})`,
          details: { ...result.details, cached: true },
        };
      }
    } catch {
      // A cache miss or a Redis problem just means we probe the database.
    }
  }

  const startTime = Date.now();
  const timestamp = new Date().toISOString();

  try {
    await run();
    const responseTime = Date.now() - startTime;
    const result: ServiceHealthResult = {
      service,
      status: 'healthy',
      responseTime,
      message: `${label} connection successful (${responseTime}ms)`,
      timestamp,
    };

    if (DB_HEALTH_CACHE_SECONDS > 0) {
      await redisManager
        .set(cacheKey, JSON.stringify(result), DB_HEALTH_CACHE_SECONDS)
        .catch(() => undefined);
    }

    return result;
  } catch (error) {
    return {
      service,
      status: 'down',
      responseTime: Date.now() - startTime,
      message: `${label} connection failed`,
      error: error instanceof Error ? error.message : 'Unknown database error',
      timestamp,
    };
  }
}

/**
 * Check Neon database connectivity (Main database)
 */
export async function checkNeonDatabase(
  options?: HealthCheckOptions,
): Promise<ServiceHealthResult> {
  return probeDatabase(
    'neon-database',
    'Database',
    process.env.DATABASE_URL,
    () => db.execute(sql`SELECT 1 as health_check`),
    options,
  );
}

/**
 * Check Neon audit database connectivity
 */
export async function checkAuditDatabase(
  options?: HealthCheckOptions,
): Promise<ServiceHealthResult> {
  return probeDatabase(
    'audit-database',
    'Audit database',
    process.env.AUDITLOG_DATABASE_URL,
    () => auditDb.execute(sql`SELECT 1 as health_check`),
    options,
  );
}

/**
 * Check Stripe API connectivity
 */
export async function checkStripe(): Promise<ServiceHealthResult> {
  const startTime = Date.now();
  const timestamp = new Date().toISOString();

  if (!ENV_CONFIG.STRIPE_SECRET_KEY) {
    return {
      service: 'stripe',
      status: 'down',
      responseTime: 0,
      message: 'Stripe API key not configured',
      error: 'Missing STRIPE_SECRET_KEY',
      timestamp,
    };
  }

  try {
    const stripe = new Stripe(ENV_CONFIG.STRIPE_SECRET_KEY, {
      apiVersion: ENV_CONFIG.STRIPE_API_VERSION as Stripe.LatestApiVersion,
    });

    // Lightweight API call to check connectivity
    await stripe.balance.retrieve();
    const responseTime = Date.now() - startTime;

    return {
      service: 'stripe',
      status: 'healthy',
      responseTime,
      message: `Stripe API connection successful (${responseTime}ms)`,
      timestamp,
    };
  } catch (error) {
    const responseTime = Date.now() - startTime;
    return {
      service: 'stripe',
      status: 'down',
      responseTime,
      message: 'Stripe API connection failed',
      error: error instanceof Error ? error.message : 'Unknown Stripe error',
      timestamp,
    };
  }
}

/**
 * Check Clerk API connectivity
 */
export async function checkClerk(): Promise<ServiceHealthResult> {
  const startTime = Date.now();
  const timestamp = new Date().toISOString();

  if (!ENV_CONFIG.CLERK_SECRET_KEY) {
    return {
      service: 'clerk',
      status: 'down',
      responseTime: 0,
      message: 'Clerk API key not configured',
      error: 'Missing CLERK_SECRET_KEY',
      timestamp,
    };
  }

  try {
    // Make a lightweight API call to check Clerk connectivity
    const response = await fetch('https://api.clerk.com/v1/users?limit=1', {
      headers: {
        Authorization: `Bearer ${ENV_CONFIG.CLERK_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
    });

    const responseTime = Date.now() - startTime;

    if (!response.ok) {
      return {
        service: 'clerk',
        status: 'down',
        responseTime,
        message: 'Clerk API returned error',
        error: `HTTP ${response.status}: ${response.statusText}`,
        timestamp,
      };
    }

    return {
      service: 'clerk',
      status: 'healthy',
      responseTime,
      message: `Clerk API connection successful (${responseTime}ms)`,
      timestamp,
    };
  } catch (error) {
    const responseTime = Date.now() - startTime;
    return {
      service: 'clerk',
      status: 'down',
      responseTime,
      message: 'Clerk API connection failed',
      error: error instanceof Error ? error.message : 'Unknown Clerk error',
      timestamp,
    };
  }
}

/**
 * Check Upstash Redis connectivity
 */
export async function checkRedis(): Promise<ServiceHealthResult> {
  const startTime = Date.now();
  const timestamp = new Date().toISOString();

  try {
    const healthResult = await redisManager.healthCheck();

    return {
      service: 'upstash-redis',
      status: healthResult.status === 'healthy' ? 'healthy' : 'down',
      responseTime: healthResult.responseTime,
      message: healthResult.message,
      details: {
        mode: healthResult.mode,
      },
      error: healthResult.error,
      timestamp,
    };
  } catch (error) {
    const responseTime = Date.now() - startTime;
    return {
      service: 'upstash-redis',
      status: 'down',
      responseTime,
      message: 'Redis health check failed',
      error: error instanceof Error ? error.message : 'Unknown Redis error',
      timestamp,
    };
  }
}

/**
 * Check Upstash QStash connectivity
 */
export async function checkQStash(): Promise<ServiceHealthResult> {
  const startTime = Date.now();
  const timestamp = new Date().toISOString();

  try {
    const healthResult = await qstashHealthCheck();

    return {
      service: 'upstash-qstash',
      status: healthResult.status === 'healthy' ? 'healthy' : 'down',
      responseTime: healthResult.responseTime,
      message: healthResult.message,
      details: {
        configured: healthResult.configured,
      },
      error: healthResult.error,
      timestamp,
    };
  } catch (error) {
    const responseTime = Date.now() - startTime;
    return {
      service: 'upstash-qstash',
      status: 'down',
      responseTime,
      message: 'QStash health check failed',
      error: error instanceof Error ? error.message : 'Unknown QStash error',
      timestamp,
    };
  }
}

/**
 * Check Resend email service connectivity
 */
export async function checkResend(): Promise<ServiceHealthResult> {
  const startTime = Date.now();
  const timestamp = new Date().toISOString();

  if (!ENV_CONFIG.RESEND_API_KEY) {
    return {
      service: 'resend',
      status: 'down',
      responseTime: 0,
      message: 'Resend API key not configured',
      error: 'Missing RESEND_API_KEY',
      timestamp,
    };
  }

  try {
    // Use Resend SDK to check connectivity via domains endpoint (lightweight)
    const { Resend } = await import('resend');
    const resend = new Resend(ENV_CONFIG.RESEND_API_KEY);

    // List domains is a lightweight operation that verifies API connectivity
    await resend.domains.list();

    const responseTime = Date.now() - startTime;

    return {
      service: 'resend',
      status: 'healthy',
      responseTime,
      message: `Resend API connection successful (${responseTime}ms)`,
      timestamp,
    };
  } catch (error) {
    const responseTime = Date.now() - startTime;

    // Check for specific error types
    const errorMessage = error instanceof Error ? error.message : 'Unknown Resend error';
    const isAuthError = errorMessage.includes('401') || errorMessage.includes('Unauthorized');

    return {
      service: 'resend',
      status: 'down',
      responseTime,
      message: isAuthError ? 'Resend API authentication failed' : 'Resend API connection failed',
      error: errorMessage,
      timestamp,
    };
  }
}

/**
 * Check PostHog analytics connectivity
 */
export async function checkPostHog(): Promise<ServiceHealthResult> {
  const startTime = Date.now();
  const timestamp = new Date().toISOString();

  if (!ENV_CONFIG.NEXT_PUBLIC_POSTHOG_KEY || !ENV_CONFIG.NEXT_PUBLIC_POSTHOG_HOST) {
    return {
      service: 'posthog',
      status: 'down',
      responseTime: 0,
      message: 'PostHog not configured',
      error: 'Missing PostHog configuration',
      timestamp,
    };
  }

  try {
    // Check if PostHog endpoint is reachable
    const posthogHost = ENV_CONFIG.NEXT_PUBLIC_POSTHOG_HOST || 'https://app.posthog.com';
    const response = await fetch(`${posthogHost}/api/`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000), // 5 second timeout
    });

    const responseTime = Date.now() - startTime;

    // PostHog API returns 401 for unauthenticated requests, which is expected
    if (response.status === 401 || response.ok) {
      return {
        service: 'posthog',
        status: 'healthy',
        responseTime,
        message: `PostHog API reachable (${responseTime}ms)`,
        timestamp,
      };
    }

    return {
      service: 'posthog',
      status: 'degraded',
      responseTime,
      message: 'PostHog API returned unexpected status',
      details: {
        statusCode: response.status,
      },
      timestamp,
    };
  } catch (error) {
    const responseTime = Date.now() - startTime;
    return {
      service: 'posthog',
      status: 'down',
      responseTime,
      message: 'PostHog API connection failed',
      error: error instanceof Error ? error.message : 'Unknown PostHog error',
      timestamp,
    };
  }
}

/**
 * Check Vercel deployment health
 */
export async function checkVercel(): Promise<ServiceHealthResult> {
  const startTime = Date.now();
  const timestamp = new Date().toISOString();

  try {
    // Check if we're running on Vercel
    const isVercel = process.env.VERCEL === '1';
    const vercelEnv = process.env.VERCEL_ENV;
    const vercelRegion = process.env.VERCEL_REGION;

    const responseTime = Date.now() - startTime;

    return {
      service: 'vercel',
      status: 'healthy',
      responseTime,
      message: isVercel ? 'Running on Vercel' : 'Running locally',
      details: {
        environment: vercelEnv || 'local',
        region: vercelRegion || 'local',
        isVercel,
      },
      timestamp,
    };
  } catch (error) {
    const responseTime = Date.now() - startTime;
    return {
      service: 'vercel',
      status: 'degraded',
      responseTime,
      message: 'Could not determine Vercel status',
      error: error instanceof Error ? error.message : 'Unknown error',
      timestamp,
    };
  }
}

/**
 * Check all services and return comprehensive health status
 */
export async function checkAllServices(options?: HealthCheckOptions): Promise<{
  overall: 'healthy' | 'degraded' | 'down';
  services: ServiceHealthResult[];
  summary: {
    total: number;
    healthy: number;
    degraded: number;
    down: number;
  };
  timestamp: string;
}> {
  const timestamp = new Date().toISOString();

  // Run all health checks in parallel
  const [vercel, neonDb, auditDb, stripe, clerk, redis, qstash, resend, posthog] =
    await Promise.all([
      checkVercel(),
      checkNeonDatabase(options),
      checkAuditDatabase(options),
      checkStripe(),
      checkClerk(),
      checkRedis(),
      checkQStash(),
      checkResend(),
      checkPostHog(),
    ]);

  const services = [vercel, neonDb, auditDb, stripe, clerk, redis, qstash, resend, posthog];

  // Calculate summary
  const summary = {
    total: services.length,
    healthy: services.filter((s) => s.status === 'healthy').length,
    degraded: services.filter((s) => s.status === 'degraded').length,
    down: services.filter((s) => s.status === 'down').length,
  };

  // Determine overall status
  let overall: 'healthy' | 'degraded' | 'down' = 'healthy';
  if (summary.down > 0) {
    overall = 'down';
  } else if (summary.degraded > 0) {
    overall = 'degraded';
  }

  return {
    overall,
    services,
    summary,
    timestamp,
  };
}

/**
 * Get health check function for a specific service
 */
export function getServiceHealthCheck(
  service: string,
): ((options?: HealthCheckOptions) => Promise<ServiceHealthResult>) | null {
  const serviceMap: Record<string, (options?: HealthCheckOptions) => Promise<ServiceHealthResult>> =
    {
      vercel: checkVercel,
      'neon-database': checkNeonDatabase,
      'audit-database': checkAuditDatabase,
      stripe: checkStripe,
      clerk: checkClerk,
      'upstash-redis': checkRedis,
      'upstash-qstash': checkQStash,
      resend: checkResend,
      posthog: checkPostHog,
    };

  return serviceMap[service] || null;
}

/**
 * List all available services for health checks
 */
export function getAvailableServices(): string[] {
  return [
    'vercel',
    'neon-database',
    'audit-database',
    'stripe',
    'clerk',
    'upstash-redis',
    'upstash-qstash',
    'resend',
    'posthog',
  ];
}
