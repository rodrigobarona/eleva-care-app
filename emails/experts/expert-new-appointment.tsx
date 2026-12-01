import {
  EmailButton,
  EmailDetails,
  EmailLayout,
  EmailList,
  EmailMeetingLink,
} from '@/components/emails';
import { ELEVA_COLORS, ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import {
  cleanEmailName,
  formatEmailDuration,
  normalizeLocale,
  type SupportedLocale,
} from '@/emails/utils/i18n';
import { Heading, Link, Section, Text } from '@react-email/components';
import React from 'react';

interface ExpertNewAppointmentProps {
  expertName?: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  timezone?: string;
  appointmentDuration?: string;
  eventTitle?: string;
  meetLink?: string;
  notes?: string;
  /** en | pt | es | br — regional tags like `pt-BR` are normalized. */
  locale?: SupportedLocale | string;
}

interface SubjectInput {
  clientName?: string;
  eventTitle?: string;
  locale?: string;
}

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://eleva.care';
const APPOINTMENTS_URL = `${APP_URL}/appointments`;

const COPY = {
  en: {
    heading: 'New booking',
    clientFallback: 'A new client',
    greeting: (name: string) => (name ? `Hi ${name},` : 'Hi,'),
    intro: (client: string) =>
      `${client} booked a session with you. It has been added to your calendar.`,
    sessionFallback: 'New session',
    online: 'Online video call (Google Meet)',
    client: 'Client',
    email: 'Email',
    phone: 'Phone',
    date: 'Date',
    time: 'Time',
    duration: 'Duration',
    notes: 'Client notes',
    joinCall: 'Join the video call',
    copyLink: 'Or copy this link:',
    viewAppointments: 'View your appointments',
    nextTitle: 'Before the session',
    nextNotes: "Read the client's notes above.",
    nextJoin: 'Open the link a few minutes early to check your camera and microphone.',
    nextReminder: "We'll send you a reminder before the session.",
    subject: (service: string, client: string) =>
      service ? `New booking: ${service} with ${client}` : `New booking with ${client}`,
    preview: (client: string, when: string) =>
      when ? `${client} booked a session with you: ${when}` : `${client} booked a session with you`,
  },
  pt: {
    heading: 'Nova marcação',
    clientFallback: 'Um novo cliente',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (client: string) =>
      `${client} marcou uma sessão consigo. Já foi adicionada ao seu calendário.`,
    sessionFallback: 'Nova sessão',
    online: 'Videochamada online (Google Meet)',
    client: 'Cliente',
    email: 'Email',
    phone: 'Telefone',
    date: 'Data',
    time: 'Hora',
    duration: 'Duração',
    notes: 'Notas do cliente',
    joinCall: 'Entrar na videochamada',
    copyLink: 'Ou copie este link:',
    viewAppointments: 'Ver as suas marcações',
    nextTitle: 'Antes da sessão',
    nextNotes: 'Leia as notas do cliente acima.',
    nextJoin: 'Abra o link uns minutos antes para testar a câmara e o microfone.',
    nextReminder: 'Vamos enviar-lhe um lembrete antes da sessão.',
    subject: (service: string, client: string) =>
      service ? `Nova marcação: ${service} com ${client}` : `Nova marcação com ${client}`,
    preview: (client: string, when: string) =>
      when ? `${client} marcou uma sessão consigo: ${when}` : `${client} marcou uma sessão consigo`,
  },
  br: {
    heading: 'Novo agendamento',
    clientFallback: 'Um novo cliente',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (client: string) =>
      `${client} agendou uma sessão com você. Ela já foi adicionada à sua agenda.`,
    sessionFallback: 'Nova sessão',
    online: 'Videochamada online (Google Meet)',
    client: 'Cliente',
    email: 'E-mail',
    phone: 'Telefone',
    date: 'Data',
    time: 'Horário',
    duration: 'Duração',
    notes: 'Observações do cliente',
    joinCall: 'Entrar na videochamada',
    copyLink: 'Ou copie este link:',
    viewAppointments: 'Ver seus agendamentos',
    nextTitle: 'Antes da sessão',
    nextNotes: 'Leia as observações do cliente acima.',
    nextJoin: 'Abra o link alguns minutos antes para testar a câmera e o microfone.',
    nextReminder: 'Vamos enviar um lembrete antes da sessão.',
    subject: (service: string, client: string) =>
      service ? `Novo agendamento: ${service} com ${client}` : `Novo agendamento com ${client}`,
    preview: (client: string, when: string) =>
      when
        ? `${client} agendou uma sessão com você: ${when}`
        : `${client} agendou uma sessão com você`,
  },
  es: {
    heading: 'Nueva reserva',
    clientFallback: 'Un nuevo cliente',
    greeting: (name: string) => (name ? `Hola, ${name}:` : 'Hola:'),
    intro: (client: string) =>
      `${client} ha reservado una sesión contigo. Ya está añadida a tu calendario.`,
    sessionFallback: 'Nueva sesión',
    online: 'Videollamada en línea (Google Meet)',
    client: 'Cliente',
    email: 'Correo electrónico',
    phone: 'Teléfono',
    date: 'Fecha',
    time: 'Hora',
    duration: 'Duración',
    notes: 'Notas del cliente',
    joinCall: 'Unirse a la videollamada',
    copyLink: 'O copia este enlace:',
    viewAppointments: 'Ver tus citas',
    nextTitle: 'Antes de la sesión',
    nextNotes: 'Lee las notas del cliente más arriba.',
    nextJoin: 'Abre el enlace unos minutos antes para probar la cámara y el micrófono.',
    nextReminder: 'Te enviaremos un recordatorio antes de la sesión.',
    subject: (service: string, client: string) =>
      service ? `Nueva reserva: ${service} con ${client}` : `Nueva reserva con ${client}`,
    preview: (client: string, when: string) =>
      when
        ? `${client} ha reservado una sesión contigo: ${when}`
        : `${client} ha reservado una sesión contigo`,
  },
} satisfies Record<SupportedLocale, unknown>;

/**
 * Subject line for the expert's "new booking" email, in the expert's
 * language. Used by the template's <title> and by the `appointment-confirmation`
 * and `appointment-universal` (expert) workflows.
 */
export function expertNewAppointmentSubject({
  clientName,
  eventTitle,
  locale,
}: SubjectInput): string {
  const t = COPY[normalizeLocale(locale)];
  const client = cleanEmailName(clientName) || t.clientFallback.toLowerCase();
  return t.subject((eventTitle ?? '').trim(), client);
}

/** Time with its timezone, unless the caller already put the zone in the string. */
function timeWithZone(time: string, timezone: string): string {
  if (!time) return '';
  if (!timezone || time.includes(timezone)) return time;
  return `${time} (${timezone})`;
}

/**
 * Email sent to an EXPERT when a client books a session with them (the
 * patient gets appointment-confirmation.tsx). One details panel with the
 * client's name, contact (email / phone when given), date, time + timezone,
 * duration and notes; the meeting link as a button and as plain text; a link
 * to the appointments page; and a short "before the session" list — in
 * en / pt / es / br.
 *
 * Rows with empty values are hidden. Realistic sample values live only in
 * `PreviewProps` (see plan: fix_fake_email_content_bug).
 *
 * @example
 * ```tsx
 * <ExpertNewAppointmentTemplate
 *   expertName="Patricia Mota"
 *   clientName="Marta Carvalho"
 *   clientEmail="marta@example.com"
 *   clientPhone="+351 912 345 678"
 *   appointmentDate="quarta-feira, 21 de janeiro de 2026"
 *   appointmentTime="12:30"
 *   timezone="Europe/Lisbon"
 *   appointmentDuration="45 minutes"
 *   eventTitle="Fisioterapia pélvica"
 *   meetLink="https://meet.google.com/abc-defg-hij"
 *   locale="pt"
 * />
 * ```
 */
export default function ExpertNewAppointmentTemplate({
  expertName = '',
  clientName = '',
  clientEmail,
  clientPhone,
  appointmentDate = '',
  appointmentTime = '',
  timezone = '',
  appointmentDuration = '',
  eventTitle = '',
  meetLink,
  notes,
  locale = 'en',
}: ExpertNewAppointmentProps) {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];

  const clientDisplay = cleanEmailName(clientName);
  const client = clientDisplay || t.clientFallback;
  const service = eventTitle.trim();
  const when = [appointmentDate, appointmentTime].filter(Boolean).join(', ');

  const subject = expertNewAppointmentSubject({ clientName, eventTitle, locale: lang });
  const previewText = t.preview(client, when);

  const linkStyle = { color: ELEVA_COLORS.primary, textDecoration: 'none' };

  return (
    <EmailLayout subject={subject} previewText={previewText} locale={lang}>
      <Section>
        <Heading style={{ ...ELEVA_TEXT_STYLES.heading1, margin: '0 0 20px 0' }}>
          {t.heading}
        </Heading>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 8px 0' }}>
          {t.greeting(cleanEmailName(expertName))}
        </Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0' }}>{t.intro(client)}</Text>
      </Section>

      <EmailDetails
        title={service || t.sessionFallback}
        subtitle={meetLink ? t.online : undefined}
        items={[
          { label: t.client, value: clientDisplay },
          {
            label: t.email,
            value: clientEmail?.trim() ? (
              <Link href={`mailto:${clientEmail.trim()}`} style={linkStyle}>
                {clientEmail.trim()}
              </Link>
            ) : undefined,
          },
          {
            label: t.phone,
            value: clientPhone?.trim() ? (
              <Link href={`tel:${clientPhone.replace(/\s+/g, '')}`} style={linkStyle}>
                {clientPhone.trim()}
              </Link>
            ) : undefined,
          },
          { label: t.date, value: appointmentDate },
          { label: t.time, value: timeWithZone(appointmentTime, timezone) },
          { label: t.duration, value: formatEmailDuration(appointmentDuration, lang) },
          { label: t.notes, value: notes },
        ]}
      >
        {meetLink && (
          <EmailMeetingLink href={meetLink} buttonLabel={t.joinCall} copyLabel={t.copyLink} />
        )}
      </EmailDetails>

      <Section style={{ margin: '0 0 8px 0' }}>
        <EmailButton href={APPOINTMENTS_URL} variant={meetLink ? 'secondary' : 'primary'}>
          {t.viewAppointments}
        </EmailButton>
      </Section>

      <EmailList
        title={t.nextTitle}
        items={[notes?.trim() ? t.nextNotes : '', meetLink ? t.nextJoin : '', t.nextReminder]}
      />
    </EmailLayout>
  );
}

// Sample data for React Email preview only — never used in production rendering.
ExpertNewAppointmentTemplate.PreviewProps = {
  expertName: 'Patricia Mota',
  clientName: 'Marta Carvalho',
  clientEmail: 'marta.carvalho@example.com',
  clientPhone: '+351 912 345 678',
  appointmentDate: 'quarta-feira, 21 de janeiro de 2026',
  appointmentTime: '12:30',
  timezone: 'Europe/Lisbon',
  appointmentDuration: '45 minutes',
  eventTitle: 'Fisioterapia pélvica',
  meetLink: 'https://meet.google.com/qse-fcws-idk',
  notes: 'Dor lombar desde o segundo trimestre.',
  locale: 'pt',
} as ExpertNewAppointmentProps;
