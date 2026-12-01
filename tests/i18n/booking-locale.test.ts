import { resolveExpertLocale } from '@/lib/i18n/expert-locale';
import {
  bookingLocaleOrEnglish,
  extractLocaleFromPaymentIntent,
  toBookingLocale,
  toRoutingLocale,
} from '@/lib/utils/locale';
import { localizeNamed, packLineItemDescription } from '@/server/localized-content';
import type Stripe from 'stripe';

jest.mock('@/drizzle/db', () => ({ db: { query: {} } }));

describe('client language (booking locale)', () => {
  it('stores Brazilian Portuguese as br and never collapses it to pt', () => {
    expect(toBookingLocale('pt-BR')).toBe('br');
    expect(toBookingLocale('pt_br')).toBe('br');
    expect(toBookingLocale('br')).toBe('br');
    expect(toBookingLocale('pt')).toBe('pt');
    expect(toBookingLocale('pt-PT')).toBe('pt');
    expect(toBookingLocale('es-AR')).toBe('es');
    expect(toBookingLocale('en-US')).toBe('en');
    expect(toBookingLocale('fr')).toBe('en');
  });

  it('records no language rather than a made-up English one', () => {
    expect(toBookingLocale(undefined)).toBeNull();
    expect(toBookingLocale('  ')).toBeNull();
    expect(bookingLocaleOrEnglish(null)).toBe('en');
  });

  it('maps br back to the site prefix', () => {
    expect(toRoutingLocale('br')).toBe('pt-BR');
    expect(toRoutingLocale('pt')).toBe('pt');
    expect(toRoutingLocale(null)).toBe('en');
  });

  it('reads the checkout metadata (meeting JSON first, then the flat keys)', () => {
    const pi = (metadata: Record<string, string>) =>
      ({ id: 'pi_1', metadata }) as unknown as Stripe.PaymentIntent;
    expect(extractLocaleFromPaymentIntent(pi({ meeting: '{"locale":"pt-BR"}' }))).toBe('br');
    expect(extractLocaleFromPaymentIntent(pi({ meeting: '{"loc":"es"}' }))).toBe('es');
    expect(extractLocaleFromPaymentIntent(pi({ locale: 'pt' }))).toBe('pt');
    expect(extractLocaleFromPaymentIntent(pi({}))).toBe('en');
  });
});

describe("expert's language", () => {
  it('uses their choice, else their country', () => {
    expect(resolveExpertLocale({ locale: 'es', country: 'PT' })).toBe('es');
    expect(resolveExpertLocale({ locale: null, country: 'BR' })).toBe('br');
    expect(resolveExpertLocale({ locale: null, country: 'PT' })).toBe('pt');
    expect(resolveExpertLocale({ locale: undefined, country: 'US' })).toBe('en');
    expect(resolveExpertLocale({ locale: 'pt-BR', country: 'PT' })).toBe('br');
  });
});

describe('localized service and pack names', () => {
  const event = {
    name: 'Fisioterapia pélvica',
    description: 'Original',
    translations: {
      en: { name: 'Pelvic physiotherapy' },
      br: { name: 'Fisioterapia pélvica (BR)' },
    },
  };
  const options = { sourceLocale: 'pt', offered: ['pt', 'en', 'br'] };

  it('translates into the reader language and keeps the original otherwise', () => {
    expect(localizeNamed(event, 'en', options).name).toBe('Pelvic physiotherapy');
    expect(localizeNamed(event, 'br', options).name).toBe('Fisioterapia pélvica (BR)');
    expect(localizeNamed(event, 'pt', options).name).toBe('Fisioterapia pélvica');
    // Spanish isn't offered: falls back to English, then the original.
    expect(localizeNamed(event, 'es', options).name).toBe('Pelvic physiotherapy');
  });

  it('writes the pack line item in the buyer language', () => {
    const values = { sessionsCount: 5, eventName: 'Physio', expertName: 'Patricia Mota' };
    expect(packLineItemDescription('en', values)).toBe('5 sessions of Physio with Patricia Mota');
    expect(packLineItemDescription('pt-BR', values)).toBe('5 sessões de Physio com Patricia Mota');
    expect(packLineItemDescription('es', values)).toBe('5 sesiones de Physio con Patricia Mota');
  });
});
