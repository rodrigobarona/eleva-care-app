/**
 * Stripe API version the code is written against.
 *
 * Kept in its own module so client-imported config (config/env.ts) can use it
 * without bundling the full Stripe config.
 *
 * All three webhook endpoints are pinned to this version in the Stripe
 * dashboard, so request responses and webhook payloads share one shape.
 * Code depends on it (e.g. `promotionCodes.create({ promotion })`).
 * Upgrade deliberately: change this, the `STRIPE_API_VERSION` env var and the
 * webhook endpoints (add new endpoints at the new version) together.
 */
export const DEFAULT_STRIPE_API_VERSION = '2025-09-30.clover';
