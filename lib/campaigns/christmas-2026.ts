/**
 * Christmas 2026: one thank-you email to every past client, with a personal
 * note from each expert they saw. Each expert approves their note first (or
 * an admin does, after confirming with them); clients of experts who haven't
 * approved aren't sent.
 *
 * Safe to import from client components (no server code here).
 */

export type CampaignLocale = 'pt' | 'en';

export const CAMPAIGN_LOCALES: readonly CampaignLocale[] = ['pt', 'en'];

/** The longest note an expert can write (the drafts are ~350 characters). */
export const CHRISTMAS_NOTE_MAX_LENGTH = 600;

export const CHRISTMAS_2026 = {
  id: 'christmas-2026',
  /** When the team plans to press "send": Thu 18 Dec 2026, 10:00 in Lisbon (display only). */
  plannedSendAt: new Date('2026-12-18T10:00:00Z'),
  plannedSendTimeZone: 'Europe/Lisbon',
  /** From this moment the dashboard card is gone (and experts can't edit). */
  closesAt: new Date('2026-12-26T00:00:00Z'),
  /** Replies go to the support inbox (as on the other client emails). */
  replyTo: 'support@eleva.care',
  /** Recorded on `email_unsubscribes.source`. */
  unsubscribeSource: 'christmas-2026',
  /** The note used when an expert's own note is empty. */
  defaultNotes: {
    pt: 'Agradeço a confiança que depositou em mim ao longo deste ano. Desejo-lhe um Natal sereno, rodeado de quem mais gosta, e um 2027 com muita saúde.',
    en: 'Thank you for the trust you placed in me this year. I wish you a peaceful Christmas surrounded by the people you love, and a healthy 2027.',
  } satisfies Record<CampaignLocale, string>,
} as const;

/** "Feliz Natal, Ana ✨" / "Merry Christmas ✨" (no name). */
export function christmasSubject(locale: CampaignLocale, clientFirstName?: string | null): string {
  const name = clientFirstName?.trim();
  const greeting = locale === 'pt' ? 'Feliz Natal' : 'Merry Christmas';
  return name ? `${greeting}, ${name} ✨` : `${greeting} ✨`;
}

/** "A and B" / "A e B"; "A, B and C". */
function joinNames(names: string[], and: string): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`;
}

/** The inbox preview line: who the notes are from. */
export function christmasPreheader(locale: CampaignLocale, expertNames: string[]): string {
  if (locale === 'pt') {
    if (expertNames.length === 0) return 'Uma mensagem de toda a equipa Eleva Care.';
    if (expertNames.length === 1) {
      return `Uma mensagem de ${expertNames[0]} e de toda a equipa Eleva Care.`;
    }
    return `Mensagens de ${expertNames.join(', de ')} e de toda a equipa Eleva Care.`;
  }
  if (expertNames.length === 0) return 'A note from everyone at Eleva Care.';
  if (expertNames.length === 1) return `A note from ${expertNames[0]} and everyone at Eleva Care.`;
  return `Notes from ${joinNames([...expertNames, 'everyone at Eleva Care'], 'and')}.`;
}

/** The address inside `Name <address>` (or the value itself when it's a bare address). */
export function emailAddressOf(from: string): string {
  const match = from.match(/<([^<>]+)>/);
  return (match ? match[1] : from).trim();
}

/**
 * The sender: "Patricia Mota via Eleva Care" when the email has one expert's
 * note, "Eleva Care" when it has several. The address is the bookings sender
 * (`RESEND_EMAIL_BOOKINGS_FROM`, which may be `Name <address>`). The name is
 * always quoted: some experts' names contain a comma ("Raquel Cristóvão, PT").
 */
export function christmasFromAddress(expertNames: string[], bookingsFrom: string): string {
  const displayName = expertNames.length === 1 ? `${expertNames[0]} via Eleva Care` : 'Eleva Care';
  const quoted = displayName.replace(/[\\"]/g, (char) => `\\${char}`);
  return `"${quoted}" <${emailAddressOf(bookingsFrom)}>`;
}

/** Whether experts can still see and edit their note. */
export function isChristmasCampaignOpen(now: Date = new Date()): boolean {
  return now.getTime() < CHRISTMAS_2026.closesAt.getTime();
}
