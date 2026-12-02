import { clampText, fitFontSize, initials } from '@/lib/og/brand';
import { expertCardPath, pageCardPath, serviceCardPath } from '@/lib/og/urls';

describe('share image URLs', () => {
  it('addresses cards by what they show, never by display text', () => {
    expect(expertCardPath('patimota', { locale: 'pt', version: 'abc' })).toBe(
      '/api/og/expert/patimota?locale=pt&v=abc',
    );
    expect(
      serviceCardPath('patimota', 'chat', { locale: 'pt-BR', format: 'story', invite: 't.s' }),
    ).toBe('/api/og/service/patimota/chat?locale=pt-BR&format=story&invite=t.s');
    expect(pageCardPath('legal', { locale: 'es', doc: 'terms' })).toBe(
      '/api/og/page/legal?locale=es&doc=terms',
    );
  });

  it('leaves the default format out of the URL', () => {
    expect(pageCardPath('home', { locale: 'en', format: 'og' })).toBe(
      '/api/og/page/home?locale=en',
    );
  });
});

describe('share image text', () => {
  it('shortens at a word boundary with an ellipsis', () => {
    expect(clampText('Especialista em Saúde da Mulher', 100)).toBe(
      'Especialista em Saúde da Mulher',
    );
    expect(clampText('Physical Therapist specializing in Women’s Health & Pelvic Care', 40)).toBe(
      'Physical Therapist specializing in…',
    );
    expect(clampText(null, 10)).toBe('');
  });

  it('shrinks long headings down to a floor', () => {
    expect(fitFontSize('Short', { max: 74, min: 50 }, 17)).toBe(74);
    expect(fitFontSize('A much longer expert name here', { max: 74, min: 50 }, 17)).toBe(50);
  });

  it('uses first and last initials', () => {
    expect(initials('Raquel Cristóvão, PT')).toBe('RP');
    expect(initials('Patricia Mota')).toBe('PM');
  });
});
