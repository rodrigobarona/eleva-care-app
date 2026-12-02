import { workflows } from '@/config/email-workflows';
import { describe, expect, it } from '@jest/globals';

/**
 * The pack emails must open the "My packs" page with the signed link they are
 * given, never with the buyer's address in the URL (which let anyone who typed
 * an email see that person's packs).
 */

// React Email's `render` needs dynamic imports Jest doesn't run; the static
// markup is the same for these assertions (as in email-service.test.ts).
jest.mock('@react-email/render', () => ({
  render: (element: unknown) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ReactDOMServer = require('react-dom/server');
    return Promise.resolve(ReactDOMServer.renderToStaticMarkup(element));
  },
}));

const SIGNED = 'https://eleva.care/pt/my-packs?token=abc123.def456';

async function render(workflowId: string, payload: Record<string, unknown>) {
  const definition = workflows.find((workflow) => workflow.id === workflowId);
  if (!definition) throw new Error(`No workflow ${workflowId}`);
  const [email] = await definition.render(payload);
  return email;
}

describe('pack emails link to My packs with a signed link', () => {
  it('pack-purchase-confirmation', async () => {
    const email = await render('pack-purchase-confirmation', {
      buyerName: 'Marta Carvalho',
      packName: 'Pack de 5 sessões',
      eventName: 'Fisioterapia pélvica',
      expertName: 'Patricia Mota',
      sessionsCount: 5,
      promotionCode: 'PACK-XYZ-123',
      expiresAt: '2027-06-01T00:00:00.000Z',
      bookingUrl: 'https://eleva.care/pt/patricia-mota',
      myPacksUrl: SIGNED,
      locale: 'pt',
    });

    expect(email.body).toContain('my-packs?token=abc123.def456');
    expect(email.body).not.toMatch(/my-packs\?email=/);
  });

  it('pack-purchase-confirmation is not sent without the signed link', async () => {
    await expect(
      render('pack-purchase-confirmation', {
        buyerName: 'Marta Carvalho',
        packName: 'Pack de 5 sessões',
        eventName: 'Fisioterapia pélvica',
        expertName: 'Patricia Mota',
        sessionsCount: 5,
        promotionCode: 'PACK-XYZ-123',
        expiresAt: '2027-06-01T00:00:00.000Z',
        bookingUrl: 'https://eleva.care/pt/patricia-mota',
        locale: 'pt',
      }),
    ).rejects.toThrow(/myPacksUrl/);
  });

  it('pack-session-used', async () => {
    const email = await render('pack-session-used', {
      sessionsRemaining: 3,
      sessionsTotal: 5,
      myPacksUrl: SIGNED,
      locale: 'pt',
    });

    expect(email.body).toContain('my-packs?token=abc123.def456');
  });

  it.each([
    ['en', 'Your link to your session packs', 'View my packs'],
    ['pt', 'O link para os seus packs de sessões', 'Ver os meus packs'],
    ['es', 'El enlace a tus packs de sesiones', 'Ver mis packs'],
    ['pt-BR', 'O link para seus pacotes de sessões', 'Ver meus pacotes'],
  ])('my-packs-link in %s', async (locale, subject, button) => {
    const email = await render('my-packs-link', { myPacksUrl: SIGNED, locale });

    expect(email.subject).toBe(subject);
    expect(email.body).toContain('my-packs?token=abc123.def456');
    expect(email.body).toContain(button);
  });
});
