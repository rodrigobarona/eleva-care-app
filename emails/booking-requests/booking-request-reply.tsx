import { EmailButton, EmailDetails, EmailLayout } from '@/components/emails';
import { ELEVA_COLORS, ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import {
  cleanEmailName,
  formatEmailDuration,
  normalizeLocale,
  type SupportedLocale,
} from '@/emails/utils/i18n';
import { emailDateParts } from '@/lib/integrations/email/dates';
import { Heading, Section, Text } from '@react-email/components';
import React from 'react';

interface BookingRequestReplyProps {
  clientName?: string;
  expertName?: string;
  serviceName?: string;
  /** The private booking link for the offered time. */
  bookingUrl?: string;
  /** ISO start of the offered time. */
  startTime?: string;
  /** IANA timezone to show the time in. */
  timezone?: string;
  durationMinutes?: number;
  /** Optional note from the expert. */
  message?: string;
  /** ISO time when the link stops working. */
  expiresAt?: string;
  /** en | pt | es | br — regional tags like `pt-BR` are normalized. */
  locale?: SupportedLocale | string;
}

interface SubjectInput {
  expertName?: string;
  locale?: string;
}

const COPY = {
  en: {
    heading: 'A time for you',
    expertFallback: 'Your expert',
    greeting: (name: string) => (name ? `Hi ${name},` : 'Hi,'),
    intro: (expert: string) => `${expert} looked at their calendar and has a time for you.`,
    sessionFallback: 'Your session',
    date: 'Date',
    time: 'Time',
    duration: 'Duration',
    expert: 'Expert',
    noteFrom: (expert: string) => `A note from ${expert}`,
    book: 'Book this time',
    linkOnly:
      "The link is only for you and for this exact time. The time isn't held until you book, so book soon.",
    validUntil: (when: string) => `It works until ${when}.`,
    subject: (expert: string) => `${expert} has a time for you`,
  },
  pt: {
    heading: 'Um horário para si',
    expertFallback: 'O seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (expert: string) => `${expert} consultou o calendário e tem um horário para si.`,
    sessionFallback: 'A sua sessão',
    date: 'Data',
    time: 'Hora',
    duration: 'Duração',
    expert: 'Especialista',
    noteFrom: (expert: string) => `Mensagem de ${expert}`,
    book: 'Marcar este horário',
    linkOnly:
      'O link é só para si e serve apenas para este horário. O horário só fica garantido quando marcar, por isso marque em breve.',
    validUntil: (when: string) => `É válido até ${when}.`,
    subject: (expert: string) => `${expert} tem um horário para si`,
  },
  br: {
    heading: 'Um horário para você',
    expertFallback: 'Seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (expert: string) => `${expert} verificou a agenda e tem um horário para você.`,
    sessionFallback: 'Sua sessão',
    date: 'Data',
    time: 'Horário',
    duration: 'Duração',
    expert: 'Especialista',
    noteFrom: (expert: string) => `Mensagem de ${expert}`,
    book: 'Agendar este horário',
    linkOnly:
      'O link é só seu e vale apenas para este horário. O horário só fica garantido quando você agendar, então agende logo.',
    validUntil: (when: string) => `Ele vale até ${when}.`,
    subject: (expert: string) => `${expert} tem um horário para você`,
  },
  es: {
    heading: 'Una hora para ti',
    expertFallback: 'Tu especialista',
    greeting: (name: string) => (name ? `Hola, ${name}:` : 'Hola:'),
    intro: (expert: string) => `${expert} ha revisado su calendario y tiene una hora para ti.`,
    sessionFallback: 'Tu sesión',
    date: 'Fecha',
    time: 'Hora',
    duration: 'Duración',
    expert: 'Especialista',
    noteFrom: (expert: string) => `Mensaje de ${expert}`,
    book: 'Reservar esta hora',
    linkOnly:
      'El enlace es solo para ti y para esta hora exacta. La hora no queda reservada hasta que reserves, así que hazlo pronto.',
    validUntil: (when: string) => `Puedes usarlo hasta el ${when}.`,
    subject: (expert: string) => `${expert} tiene una hora para ti`,
  },
} satisfies Record<SupportedLocale, unknown>;

/**
 * Subject of the client's "a time for you" email, in the client's language.
 * Used by the template's <title> and by the `booking-request-reply` workflow
 * (config/email-workflows.ts).
 */
export function bookingRequestReplySubject({ expertName, locale }: SubjectInput): string {
  const t = COPY[normalizeLocale(locale)];
  return t.subject(cleanEmailName(expertName) || t.expertFallback);
}

/** Localized date parts, or null when the ISO string isn't a valid date. */
function dateParts(iso: string | undefined, timezone: string | undefined, lang: SupportedLocale) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return emailDateParts(date, timezone, lang);
}

/**
 * Email sent to a CLIENT when the expert answers their booking request with
 * a time: the offered date, time (in `timezone`) and duration, the expert's
 * note as a quote when given, and a button to the private booking link,
 * plus when the link stops working — in en / pt / es / br.
 */
export default function BookingRequestReplyTemplate({
  clientName = '',
  expertName = '',
  serviceName = '',
  bookingUrl,
  startTime,
  timezone,
  durationMinutes,
  message,
  expiresAt,
  locale = 'en',
}: BookingRequestReplyProps) {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];

  const expertDisplay = cleanEmailName(expertName);
  const expert = expertDisplay || t.expertFallback;
  const service = serviceName.trim();
  const note = message?.trim() ?? '';

  const start = dateParts(startTime, timezone, lang);
  const expiry = dateParts(expiresAt, timezone, lang);

  const subject = bookingRequestReplySubject({ expertName, locale: lang });
  const previewText = start ? `${t.intro(expert)} ${start.dateTime}` : t.intro(expert);

  return (
    <EmailLayout subject={subject} previewText={previewText} locale={lang}>
      <Section>
        <Heading style={{ ...ELEVA_TEXT_STYLES.heading1, margin: '0 0 20px 0' }}>
          {t.heading}
        </Heading>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 8px 0' }}>
          {t.greeting(cleanEmailName(clientName))}
        </Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0' }}>{t.intro(expert)}</Text>
      </Section>

      <EmailDetails
        title={service || t.sessionFallback}
        items={[
          { label: t.date, value: start?.date },
          { label: t.time, value: start ? `${start.time} (${start.timeZone})` : undefined },
          { label: t.duration, value: formatEmailDuration(durationMinutes, lang) },
          { label: t.expert, value: expertDisplay },
        ]}
      />

      {note && (
        <Section
          style={{
            margin: '0 0 24px 0',
            padding: '2px 0 2px 16px',
            borderLeft: `3px solid ${ELEVA_COLORS.primaryLight}`,
          }}
        >
          <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '0 0 4px 0' }}>
            {t.noteFrom(expert)}
          </Text>
          <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0', whiteSpace: 'pre-line' }}>
            {note}
          </Text>
        </Section>
      )}

      <Section style={{ margin: '0 0 8px 0' }}>
        {bookingUrl && <EmailButton href={bookingUrl}>{t.book}</EmailButton>}
        <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '16px 0 0 0' }}>
          {t.linkOnly}
          {expiry ? ` ${t.validUntil(`${expiry.dateTime} (${expiry.timeZone})`)}` : ''}
        </Text>
      </Section>
    </EmailLayout>
  );
}

// Sample data for React Email preview only — never used in production rendering.
BookingRequestReplyTemplate.PreviewProps = {
  clientName: 'Ana Silva',
  expertName: 'Joana Costa',
  serviceName: 'Fisioterapia pélvica',
  bookingUrl: 'https://eleva.care/pt/joana-costa/fisioterapia-pelvica?invite=sample',
  startTime: '2026-12-09T18:30:00.000Z',
  timezone: 'Europe/Lisbon',
  durationMinutes: 45,
  message: 'Consigo às 18h30 de quarta-feira. Se não der jeito, diga-me.',
  expiresAt: '2026-12-08T18:30:00.000Z',
  locale: 'pt',
} as BookingRequestReplyProps;
