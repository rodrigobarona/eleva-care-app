import { type ChristmasEmailExpert, renderChristmasEmail } from '@/emails/campaigns/christmas-2026';
import {
  christmasFromAddress,
  christmasPreheader,
  christmasSubject,
} from '@/lib/campaigns/christmas-2026';

// React Email's `render` needs dynamic imports that Jest's default config
// can't run; renderToStaticMarkup gives the same HTML for these checks.
jest.mock('@react-email/render', () => ({
  render: (element: unknown) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ReactDOMServer = require('react-dom/server');
    return Promise.resolve(ReactDOMServer.renderToStaticMarkup(element));
  },
  toPlainText: (html: string) =>
    html
      .replace(/<style[\s\S]*?<\/style>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
}));

const unsubscribeUrl = 'https://eleva.care/api/unsubscribe?e=ana%40example.com&t=abc&l=pt';

const patricia: ChristmasEmailExpert = {
  name: 'Patricia Mota',
  firstName: 'Patricia',
  photoUrl: 'https://img.example.com/patricia.jpg',
  profileUrl: 'https://eleva.care/pt/patimota',
  note: 'Passo os meus dias entre a investigação e a prática.',
};
const raquel: ChristmasEmailExpert = {
  name: 'Raquel Cristóvão, PT',
  firstName: 'Raquel',
  photoUrl: null,
  profileUrl: 'https://eleva.care/pt/raquel',
  note: 'Ao fim de mais de quinze anos de prática.',
};

/** HTML-escaped as React renders text. */
const escaped = (text: string) => text.replace(/&/g, '&amp;');

describe('renderChristmasEmail', () => {
  it('renders the pt email with one expert', async () => {
    const email = await renderChristmasEmail({
      locale: 'pt',
      clientFirstName: 'Ana',
      experts: [patricia],
      unsubscribeUrl,
    });

    expect(email.subject).toBe('Feliz Natal, Ana ✨');
    expect(email.html).toContain('lang="pt-PT"');
    expect(email.html).toContain('Feliz Natal, Ana');
    expect(email.html).toContain('Olá, Ana,');
    expect(email.html).toContain('Este ano houve alguém que quis deixar-lhe uma palavra especial:');
    expect(email.html).toContain(`«${patricia.note}»`);
    expect(email.html).toContain('Uma mensagem de');
    expect(email.html).toContain('— Patricia');
    expect(email.html).toContain('Visitar a página de Patricia');
    expect(email.html).toContain('href="https://eleva.care/pt/patimota"');
    expect(email.html).toContain(patricia.photoUrl);
    expect(email.html).toContain(escaped(unsubscribeUrl));
    expect(email.html).toContain('Cancelar subscrição');
    expect(email.html).toContain('#006D77');
    expect(email.html).not.toContain('{{');
    expect(email.preheader).toBe('Uma mensagem de Patricia Mota e de toda a equipa Eleva Care.');
    expect(email.text).toContain(patricia.note);
    expect(email.text).not.toContain('{{');
  });

  it('renders the en email with two experts, one note block each', async () => {
    const email = await renderChristmasEmail({
      locale: 'en',
      clientFirstName: 'Anna',
      experts: [
        { ...patricia, profileUrl: 'https://eleva.care/patimota', note: 'I spend my days.' },
        { ...raquel, profileUrl: 'https://eleva.care/raquel', note: 'After fifteen years.' },
      ],
      unsubscribeUrl,
    });

    expect(email.subject).toBe('Merry Christmas, Anna ✨');
    expect(email.html).toContain('lang="en"');
    expect(email.html).toContain('Hello Anna,');
    expect(email.html).toContain('And two people wanted to leave you a special note this year:');
    expect(email.html).toContain('“I spend my days.”');
    expect(email.html).toContain('“After fifteen years.”');
    expect(email.html.match(/A note from/g)).toHaveLength(2);
    expect(email.html).toContain('— Raquel');
    // The button goes to the first (most recent) expert.
    expect(email.html).toContain('Visit Patricia’s page');
    expect(email.html).toContain('href="https://eleva.care/patimota"');
    // No photo for Raquel: only Patricia's image (plus the logo).
    expect(email.html.match(/<img/g)).toHaveLength(2);
    expect(email.html).toContain(escaped(unsubscribeUrl));
    expect(email.html).not.toContain('{{');
    expect(email.preheader).toBe(
      'Notes from Patricia Mota, Raquel Cristóvão, PT and everyone at Eleva Care.',
    );
  });

  it('renders the pt email with two experts and no client name', async () => {
    const email = await renderChristmasEmail({
      locale: 'pt',
      experts: [patricia, raquel],
      unsubscribeUrl,
    });

    expect(email.subject).toBe('Feliz Natal ✨');
    expect(email.html).toContain('Olá,');
    expect(email.html).not.toContain('Olá, ,');
    expect(email.html).toContain(
      'Este ano, duas pessoas quiseram deixar-lhe uma palavra especial:',
    );
    expect(email.html).toContain(`«${patricia.note}»`);
    expect(email.html).toContain(`«${raquel.note}»`);
    expect(email.html.match(/Uma mensagem de/g)).toHaveLength(2);
    expect(email.html).not.toContain('{{');
  });

  it('renders the en email with one expert', async () => {
    const email = await renderChristmasEmail({
      locale: 'en',
      clientFirstName: null,
      experts: [{ ...patricia, note: 'Thank you for your trust.' }],
      unsubscribeUrl,
    });
    expect(email.subject).toBe('Merry Christmas ✨');
    expect(email.html).toContain('Hello,');
    expect(email.html).toContain('And someone wanted to leave you a special note this year:');
    expect(email.html).toContain('“Thank you for your trust.”');
    expect(email.html).toContain('Unsubscribe');
    expect(email.html).not.toContain('{{');
  });

  it('escapes notes (no HTML injection)', async () => {
    const email = await renderChristmasEmail({
      locale: 'en',
      experts: [{ ...patricia, note: '<script>alert(1)</script>' }],
      unsubscribeUrl,
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
  });
});

describe('campaign copy helpers', () => {
  it('builds subjects with and without a name', () => {
    expect(christmasSubject('pt', ' Ana ')).toBe('Feliz Natal, Ana ✨');
    expect(christmasSubject('pt', '')).toBe('Feliz Natal ✨');
    expect(christmasSubject('en', 'Anna')).toBe('Merry Christmas, Anna ✨');
  });

  it('builds preheaders for several experts', () => {
    expect(christmasPreheader('pt', ['A B', 'C D'])).toBe(
      'Mensagens de A B, de C D e de toda a equipa Eleva Care.',
    );
    expect(christmasPreheader('en', ['A B'])).toBe('A note from A B and everyone at Eleva Care.');
  });

  it('sends from "<expert> via Eleva Care" or "Eleva Care", quoting the name', () => {
    const bookings = 'Eleva Care <bookings@notifications.eleva.care>';
    expect(christmasFromAddress(['Patricia Mota'], bookings)).toBe(
      '"Patricia Mota via Eleva Care" <bookings@notifications.eleva.care>',
    );
    expect(christmasFromAddress(['Raquel Cristóvão, PT'], bookings)).toBe(
      '"Raquel Cristóvão, PT via Eleva Care" <bookings@notifications.eleva.care>',
    );
    expect(christmasFromAddress(['A', 'B'], 'bookings@eleva.care')).toBe(
      '"Eleva Care" <bookings@eleva.care>',
    );
  });
});
