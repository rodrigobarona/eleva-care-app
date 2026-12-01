/**
 * One-off: fill meetings.locale and slot_reservations.locale for upcoming
 * sessions and active holds created before those columns existed, from the
 * client's checkout language stored in Stripe PaymentIntent metadata.
 * Free bookings have no PaymentIntent and stay null (emails use English).
 *
 *   pnpm tsx --env-file=.env.local scripts/i18n/backfill-booking-locales.ts [--apply]
 */
import { neon } from '@neondatabase/serverless';
import Stripe from 'stripe';

import { extractLocaleFromPaymentIntent } from '../../lib/utils/locale';

const apply = process.argv.includes('--apply');
const sql = neon(process.env.DATABASE_URL!);
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

async function localeFor(paymentIntentId: string) {
  const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
  const raw = pi.metadata?.meeting || pi.metadata?.locale || pi.metadata?.loc;
  return raw ? extractLocaleFromPaymentIntent(pi) : null;
}

(async () => {
  const meetings = await sql`select id, "stripePaymentIntentId" pi from meetings
    where locale is null and "startTime" > now() and "stripePaymentIntentId" is not null`;
  const holds = await sql`select id, stripe_payment_intent_id pi from slot_reservations
    where locale is null and expires_at > now() and stripe_payment_intent_id is not null`;
  console.log(`meetings: ${meetings.length}, holds: ${holds.length} (${apply ? 'APPLY' : 'dry run'})`);

  for (const [table, rows] of [['meetings', meetings], ['slot_reservations', holds]] as const) {
    for (const row of rows) {
      const locale = await localeFor(row.pi).catch(() => null);
      console.log(table, row.id, '→', locale ?? '(no locale in Stripe)');
      if (!apply || !locale) continue;
      if (table === 'meetings') {
        await sql`update meetings set locale = ${locale} where id = ${row.id} and locale is null`;
      } else {
        await sql`update slot_reservations set locale = ${locale} where id = ${row.id} and locale is null`;
      }
    }
  }
})();
