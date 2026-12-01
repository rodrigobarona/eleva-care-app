import { EmailDetails, EmailLayout, EmailList, EmailMeetingLink } from '@/components/emails';
import { ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import {
  cleanEmailName,
  formatEmailDuration,
  normalizeLocale,
  type SupportedLocale,
} from '@/emails/utils/i18n';
import { Heading, Section, Text } from '@react-email/components';
import React from 'react';

interface AppointmentConfirmationProps {
  expertName?: string;
  clientName?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  timezone?: string;
  appointmentDuration?: string;
  eventTitle?: string;
  meetLink?: string;
  notes?: string;
  /** en | pt | es | br — regional tags like `pt-BR` are normalized. */
  locale?: string;
}

interface SubjectInput {
  expertName?: string;
  eventTitle?: string;
  locale?: string;
}

const COPY = {
  en: {
    heading: 'Booking confirmed',
    expertFallback: 'your expert',
    greeting: (name: string) => (name ? `Hi ${name},` : 'Hi,'),
    intro: (expert: string) => `Your session with ${expert} is confirmed. Here are the details.`,
    sessionFallback: 'Your session',
    online: 'Online video call (Google Meet)',
    date: 'Date',
    time: 'Time',
    duration: 'Duration',
    expert: 'Expert',
    notes: 'Your notes',
    joinCall: 'Join the video call',
    copyLink: 'Or copy this link:',
    nextTitle: 'What happens next',
    nextInvite: "You'll also get a calendar invite with the same link.",
    nextJoin: 'At the time of your session, open the link. You can join a few minutes early.',
    nextExpert: (expert: string) =>
      `${expert} may get in touch if anything is needed before the session.`,
    nextChange: 'If you need to change or cancel, write to us at support@eleva.care.',
    subject: (service: string, expert: string) =>
      service ? `Booking confirmed: ${service} with ${expert}` : `Booking confirmed with ${expert}`,
    preview: (expert: string, when: string) =>
      when
        ? `Your session with ${expert} is confirmed: ${when}`
        : `Your session with ${expert} is confirmed`,
  },
  pt: {
    heading: 'Marcação confirmada',
    expertFallback: 'o seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (expert: string) => `A sua sessão com ${expert} está confirmada. Seguem os detalhes.`,
    sessionFallback: 'A sua sessão',
    online: 'Videochamada online (Google Meet)',
    date: 'Data',
    time: 'Hora',
    duration: 'Duração',
    expert: 'Especialista',
    notes: 'As suas notas',
    joinCall: 'Entrar na videochamada',
    copyLink: 'Ou copie este link:',
    nextTitle: 'Próximos passos',
    nextInvite: 'Vai receber também um convite de calendário com o mesmo link.',
    nextJoin: 'À hora da sessão, abra o link. Pode entrar uns minutos antes.',
    nextExpert: (expert: string) =>
      `${expert} pode entrar em contacto se for preciso alguma coisa antes da sessão.`,
    nextChange: 'Se precisar de alterar ou cancelar, fale connosco em support@eleva.care.',
    subject: (service: string, expert: string) =>
      service
        ? `Marcação confirmada: ${service} com ${expert}`
        : `Marcação confirmada com ${expert}`,
    preview: (expert: string, when: string) =>
      when
        ? `A sua sessão com ${expert} está confirmada: ${when}`
        : `A sua sessão com ${expert} está confirmada`,
  },
  br: {
    heading: 'Agendamento confirmado',
    expertFallback: 'seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (expert: string) => `Sua sessão com ${expert} está confirmada. Veja os detalhes abaixo.`,
    sessionFallback: 'Sua sessão',
    online: 'Videochamada online (Google Meet)',
    date: 'Data',
    time: 'Horário',
    duration: 'Duração',
    expert: 'Especialista',
    notes: 'Suas observações',
    joinCall: 'Entrar na videochamada',
    copyLink: 'Ou copie este link:',
    nextTitle: 'Próximos passos',
    nextInvite: 'Você também vai receber um convite da agenda com o mesmo link.',
    nextJoin: 'No horário da sessão, abra o link. Você pode entrar alguns minutos antes.',
    nextExpert: (expert: string) =>
      `${expert} pode entrar em contato se precisar de algo antes da sessão.`,
    nextChange: 'Se precisar alterar ou cancelar, fale com a gente em support@eleva.care.',
    subject: (service: string, expert: string) =>
      service
        ? `Agendamento confirmado: ${service} com ${expert}`
        : `Agendamento confirmado com ${expert}`,
    preview: (expert: string, when: string) =>
      when
        ? `Sua sessão com ${expert} está confirmada: ${when}`
        : `Sua sessão com ${expert} está confirmada`,
  },
  es: {
    heading: 'Reserva confirmada',
    expertFallback: 'tu especialista',
    greeting: (name: string) => (name ? `Hola, ${name}:` : 'Hola:'),
    intro: (expert: string) => `Tu sesión con ${expert} está confirmada. Aquí tienes los detalles.`,
    sessionFallback: 'Tu sesión',
    online: 'Videollamada en línea (Google Meet)',
    date: 'Fecha',
    time: 'Hora',
    duration: 'Duración',
    expert: 'Especialista',
    notes: 'Tus notas',
    joinCall: 'Unirse a la videollamada',
    copyLink: 'O copia este enlace:',
    nextTitle: 'Próximos pasos',
    nextInvite: 'También recibirás una invitación de calendario con el mismo enlace.',
    nextJoin: 'A la hora de la sesión, abre el enlace. Puedes entrar unos minutos antes.',
    nextExpert: (expert: string) =>
      `${expert} puede ponerse en contacto contigo si hace falta algo antes de la sesión.`,
    nextChange: 'Si necesitas cambiar o cancelar, escríbenos a support@eleva.care.',
    subject: (service: string, expert: string) =>
      service ? `Reserva confirmada: ${service} con ${expert}` : `Reserva confirmada con ${expert}`,
    preview: (expert: string, when: string) =>
      when
        ? `Tu sesión con ${expert} está confirmada: ${when}`
        : `Tu sesión con ${expert} está confirmada`,
  },
} satisfies Record<SupportedLocale, unknown>;

/**
 * Subject line for the patient's booking confirmation, in the reader's
 * language. Used by the template's <title> and by the `appointment-universal`
 * workflow (config/email-workflows.ts) so both always agree.
 */
export function appointmentConfirmationSubject({
  expertName,
  eventTitle,
  locale,
}: SubjectInput): string {
  const t = COPY[normalizeLocale(locale)];
  const expert = cleanEmailName(expertName) || t.expertFallback;
  return t.subject((eventTitle ?? '').trim(), expert);
}

/** Time with its timezone, unless the caller already put the zone in the string. */
function timeWithZone(time: string, timezone: string): string {
  if (!time) return '';
  if (!timezone || time.includes(timezone)) return time;
  return `${time} (${timezone})`;
}

/**
 * Confirmation email sent to a patient once their booking is confirmed.
 * One details panel (service, date, time + timezone, duration, expert,
 * notes), the meeting link as a button and as plain text, and a short
 * "what happens next" list — in en / pt / es / br.
 *
 * Rows with empty values are hidden. Realistic sample values live only in
 * `PreviewProps` — see the "João Silva / Consulta de Cardiologia" incident in
 * `docs/02-core-systems/notifications/08-email-render-contract.md`.
 *
 * @example
 * ```tsx
 * <AppointmentConfirmationTemplate
 *   expertName="Patricia Mota"
 *   clientName="Matilde Henriques"
 *   appointmentDate="terça-feira, 22 de abril de 2026"
 *   appointmentTime="14:00 – 14:45"
 *   timezone="Europe/Lisbon"
 *   appointmentDuration="45 min"
 *   eventTitle="Fisioterapia pélvica"
 *   meetLink="https://meet.google.com/abc-defg-hij"
 *   locale="pt"
 * />
 * ```
 */
export default function AppointmentConfirmationTemplate({
  expertName = '',
  clientName = '',
  appointmentDate = '',
  appointmentTime = '',
  timezone = '',
  appointmentDuration = '',
  eventTitle = '',
  meetLink,
  notes,
  locale = 'en',
}: AppointmentConfirmationProps) {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];

  const expertDisplay = cleanEmailName(expertName);
  const expert = expertDisplay || t.expertFallback;
  const service = eventTitle.trim();
  const when = [appointmentDate, appointmentTime].filter(Boolean).join(', ');

  const subject = appointmentConfirmationSubject({ expertName, eventTitle, locale: lang });
  const previewText = t.preview(expert, when);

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
        subtitle={meetLink ? t.online : undefined}
        items={[
          { label: t.date, value: appointmentDate },
          { label: t.time, value: timeWithZone(appointmentTime, timezone) },
          { label: t.duration, value: formatEmailDuration(appointmentDuration, lang) },
          { label: t.expert, value: expertDisplay },
          { label: t.notes, value: notes },
        ]}
      >
        {meetLink && (
          <EmailMeetingLink href={meetLink} buttonLabel={t.joinCall} copyLabel={t.copyLink} />
        )}
      </EmailDetails>

      <EmailList
        title={t.nextTitle}
        items={[
          t.nextInvite,
          meetLink ? t.nextJoin : '',
          expertDisplay ? t.nextExpert(expertDisplay) : '',
          t.nextChange,
        ]}
      />
    </EmailLayout>
  );
}

// Sample data for React Email preview only — never used in production rendering.
AppointmentConfirmationTemplate.PreviewProps = {
  expertName: 'Patricia Mota',
  clientName: 'Matilde Henriques',
  appointmentDate: 'terça-feira, 22 de abril de 2026',
  appointmentTime: '14:00 – 14:45',
  timezone: 'Europe/Lisbon',
  appointmentDuration: '45 min',
  eventTitle: 'Fisioterapia pélvica',
  meetLink: 'https://meet.google.com/abc-defg-hij',
  notes: 'Primeira sessão depois do parto.',
  locale: 'pt',
} as AppointmentConfirmationProps;
