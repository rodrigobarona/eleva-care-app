/**
 * QStash Integration Module
 *
 * Provides a unified interface for QStash queue operations, scheduling,
 * and signature validation.
 *
 * @example
 * ```typescript
 * import { qstashClient, syncQStashSchedules, validateSignature } from '@/lib/integrations/qstash';
 *
 * // Use the client
 * await qstashClient.publishJSON({
 *   url: 'https://example.com/api/webhook',
 *   body: { data: 'value' }
 * });
 *
 * // Sync cron schedules with config/qstash.ts (preview unless apply)
 * await syncQStashSchedules({ apply: true });
 * ```
 */

export { qstashClient } from './client';
export { isQStashAvailable, qstashHealthCheck } from './config';
export { syncQStashSchedules } from './schedules';
export {
  validateUpstashSignature,
  validateQStashRequest,
  createQStashAuthResponse,
} from './signature-validator';
export { isVerifiedQStashRequest } from './utils';
