import * as React from 'react';
import { EmailButton, EmailLayout } from '@/components/emails';
import {
  createTableCellStyle,
  ELEVA_CARD_STYLES,
  ELEVA_COLORS,
  ELEVA_TEXT_STYLES,
  ELEVA_TYPOGRAPHY,
} from '@/emails/utils/brand-constants';
import { cleanEmailName, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import { Heading, Hr, Section, Text } from '@react-email/components';

/**
 * Locales for which this template has a translation entry. Mirrors the
 * global `SupportedLocale` exactly — the four locales the rest of the
 * app supports. Tightening the prop type to a runtime-checked union
 * keeps the type honest: callers can't pass a value the template
 * doesn't actually translate.
 *
 * To add a new locale, extend both this union AND the `translations`
 * record below.
 */
export type AppointmentReminderLocale = 'en' | 'pt' | 'es' | 'br';

const SUBJECTS: Record<
  AppointmentReminderLocale,
  { patient: (expert: string) => string; expert: (client: string) => string; generic: string }
> = {
  en: {
    patient: (expert) => `Reminder: Your appointment with ${expert}`,
    expert: (client) => `Reminder: Appointment with ${client}`,
    generic: 'Reminder: Your upcoming appointment',
  },
  pt: {
    patient: (expert) => `Lembrete: a sua consulta com ${expert}`,
    expert: (client) => `Lembrete: Consulta com ${client}`,
    generic: 'Lembrete: a sua próxima consulta',
  },
  br: {
    patient: (expert) => `Lembrete: Sua consulta com ${expert}`,
    expert: (client) => `Lembrete: Consulta com ${client}`,
    generic: 'Lembrete: Sua próxima consulta',
  },
  es: {
    patient: (expert) => `Recordatorio: tu cita con ${expert}`,
    expert: (client) => `Recordatorio: Cita con ${client}`,
    generic: 'Recordatorio: tu próxima cita',
  },
};

/**
 * Subject of an appointment reminder (en / pt / br / es). `recipient` picks
 * the client's wording ("your appointment with <expert>") or the expert's
 * ("appointment with <client>").
 */
export function appointmentReminderSubject({
  recipient,
  expertName,
  clientName,
  locale,
}: {
  recipient: 'patient' | 'expert';
  expertName?: string | null;
  clientName?: string | null;
  locale?: string | null;
}): string {
  const t = SUBJECTS[normalizeLocale(locale)];
  const other = cleanEmailName(recipient === 'expert' ? clientName : expertName);
  if (!other) return t.generic;
  return recipient === 'expert' ? t.expert(other) : t.patient(other);
}

interface AppointmentReminderEmailProps {
  /** The reader's name (the client, or the expert when `recipient` is 'expert'). */
  patientName?: string;
  expertName?: string;
  /** Who reads it: the client (default) or the expert, who sees the client's name instead. */
  recipient?: 'patient' | 'expert';
  /** The client's name, shown to the expert. */
  clientName?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  timezone?: string;
  duration?: number;
  appointmentType?: string;
  meetingLink?: string;
  locale?: AppointmentReminderLocale | string;
}

/**
 * Reminder email sent to a patient ahead of an upcoming appointment.
 * Renders appointment details and a "Join Video Call" button when a meeting
 * link is available. Conditional rows ensure no labels appear without values.
 *
 * Realistic sample values live only in `PreviewProps` so React Email's dev
 * preview is rich while production rendering can never inherit them.
 *
 * @example
 * ```tsx
 * <AppointmentReminderEmail
 *   patientName="Matilde Henriques"
 *   expertName="Patricia Mota"
 *   appointmentType="Physiotherapy session"
 *   appointmentDate="Monday, April 20, 2026"
 *   appointmentTime="12:00 PM"
 *   timezone="Europe/Lisbon"
 *   duration={60}
 *   meetingLink="https://meet.google.com/abc-defg-hij"
 *   locale="en"
 * />
 * ```
 */
export const AppointmentReminderEmail = ({
  patientName: rawPatientName = '',
  expertName: rawExpertName = '',
  recipient = 'patient',
  clientName: rawClientName = '',
  appointmentDate = '',
  appointmentTime = '',
  timezone = '',
  duration = 0,
  appointmentType = 'Your appointment',
  meetingLink,
  locale: rawLocale = 'en',
}: AppointmentReminderEmailProps) => {
  const locale: AppointmentReminderLocale = normalizeLocale(rawLocale);
  const patientName = cleanEmailName(rawPatientName);
  const isExpert = recipient === 'expert';
  // The other person in the session: the expert for the client, the client
  // for the expert.
  const expertName = cleanEmailName(isExpert ? rawClientName : rawExpertName);
  const helloName = (word: string) => (patientName ? `${word} ${patientName}` : word);
  const SUBJECT_EXPERT_FALLBACK: Record<AppointmentReminderLocale, string> = {
    en: 'your expert',
    pt: 'o seu especialista',
    br: 'seu especialista',
    es: 'tu especialista',
  };
  const SUBJECT_CLIENT_FALLBACK: Record<AppointmentReminderLocale, string> = {
    en: 'your client',
    pt: 'o seu cliente',
    br: 'seu cliente',
    es: 'tu cliente',
  };
  const expertLabel =
    expertName || (isExpert ? SUBJECT_CLIENT_FALLBACK : SUBJECT_EXPERT_FALLBACK)[locale];
  // Per-locale fallback for the appointment-type label. Callers occasionally
  // forward an empty string when the upstream `eventName` is missing, so we
  // need a non-empty value for the banner / heading / inbox-preview
  // interpolation. Using a localized fallback keeps the email coherent
  // for non-English recipients (was previously hardcoded "Your appointment").
  const APPOINTMENT_TYPE_FALLBACK: Record<AppointmentReminderLocale, string> = {
    en: 'Your appointment',
    pt: 'A sua consulta',
    br: 'Sua consulta',
    es: 'Tu cita',
  };
  const safeAppointmentType =
    typeof appointmentType === 'string' && appointmentType.trim().length > 0
      ? appointmentType
      : APPOINTMENT_TYPE_FALLBACK[locale];

  // Internationalization support
  const translations = {
    en: {
      subject: `Reminder: Your upcoming appointment with ${expertLabel}`,
      previewText: `Reminder: Your upcoming appointment with ${expertLabel} - ${safeAppointmentType}`,
      title: 'Appointment Reminder',
      greeting: `${helloName('Hello')}, this is a friendly reminder about your upcoming appointment.`,
      yourExpert: isExpert ? 'Client' : 'Your Expert',
      date: 'Date',
      time: 'Time',
      duration: 'Duration',
      minutes: 'minutes',
      timezoneLabel: 'Timezone',
      joinVideoCall: 'Join Video Call',
      howToPrepare: 'How to prepare',
      prepareItem1: 'Have your medical history and current medications ready',
      prepareItem2: "Prepare any questions you'd like to discuss",
      prepareItem3: 'Ensure you have a stable internet connection for video calls',
      prepareItem4: 'Join the meeting 5 minutes early',
      needAssistance: 'Need assistance?',
      supportText: 'If you have any questions or need support, please contact our team.',
      footerText:
        'If you have any questions or need to make changes to your appointment, please contact our support team.',
    },
    pt: {
      subject: `Lembrete: a sua próxima consulta com ${expertLabel}`,
      previewText: `Lembrete: a sua próxima consulta com ${expertLabel} - ${safeAppointmentType}`,
      title: 'Lembrete de consulta',
      greeting: `${helloName('Olá')}, lembramos que a sua próxima consulta está a aproximar-se.`,
      yourExpert: isExpert ? 'Cliente' : 'O seu especialista',
      date: 'Data',
      time: 'Hora',
      duration: 'Duração',
      minutes: 'minutos',
      timezoneLabel: 'Fuso horário',
      joinVideoCall: 'Entrar na videochamada',
      howToPrepare: 'Como preparar-se',
      prepareItem1: 'Tenha à mão o seu historial clínico e a lista da medicação atual',
      prepareItem2: 'Prepare as questões que gostaria de abordar',
      prepareItem3: 'Certifique-se de que tem uma ligação à internet estável para a videochamada',
      prepareItem4: 'Entre na videochamada 5 minutos antes',
      needAssistance: 'Precisa de ajuda?',
      supportText: 'Se tiver alguma dúvida ou precisar de apoio, contacte a nossa equipa.',
      footerText:
        'Se tiver alguma dúvida ou precisar de alterar a sua consulta, contacte a nossa equipa de apoio ao cliente.',
    },
    // Brazilian Portuguese — mostly mirrors `pt` but uses Brazilian vocabulary
    // ("conexão de internet" stays the same, but "equipa" → "equipe",
    // "atual" stays, "videochamada" stays as it's understood in both).
    br: {
      subject: `Lembrete: Sua próxima consulta com ${expertLabel}`,
      previewText: `Lembrete: Sua próxima consulta com ${expertLabel} - ${safeAppointmentType}`,
      title: 'Lembrete de Consulta',
      greeting: `${helloName('Olá')}, este é um lembrete amigável sobre sua próxima consulta.`,
      yourExpert: isExpert ? 'Cliente' : 'Seu Especialista',
      date: 'Data',
      time: 'Hora',
      duration: 'Duração',
      minutes: 'minutos',
      timezoneLabel: 'Fuso Horário',
      joinVideoCall: 'Entrar na Videochamada',
      howToPrepare: 'Como se preparar',
      prepareItem1: 'Tenha seu histórico médico e medicamentos atuais à mão',
      prepareItem2: 'Prepare as perguntas que gostaria de discutir',
      prepareItem3: 'Garanta uma conexão de internet estável para a videochamada',
      prepareItem4: 'Entre na reunião 5 minutos antes',
      needAssistance: 'Precisa de ajuda?',
      supportText:
        'Se tiver alguma dúvida ou precisar de suporte, entre em contato com nossa equipe.',
      footerText:
        'Se tiver alguma dúvida ou precisar alterar sua consulta, entre em contato com nossa equipe de suporte.',
    },
    es: {
      subject: `Recordatorio: tu próxima cita con ${expertLabel}`,
      previewText: `Recordatorio: tu próxima cita con ${expertLabel} - ${safeAppointmentType}`,
      title: 'Recordatorio de cita',
      greeting: `${helloName('Hola')}, te recordamos que tu próxima cita se acerca.`,
      yourExpert: isExpert ? 'Cliente' : 'Tu especialista',
      date: 'Fecha',
      time: 'Hora',
      duration: 'Duración',
      minutes: 'minutos',
      timezoneLabel: 'Zona horaria',
      joinVideoCall: 'Unirse a la videollamada',
      howToPrepare: 'Cómo prepararte',
      prepareItem1: 'Ten a mano tu historial médico y la medicación que tomas actualmente',
      prepareItem2: 'Prepara las preguntas que quieras comentar',
      prepareItem3: 'Asegúrate de tener una conexión a internet estable para la videollamada',
      prepareItem4: 'Conéctate a la videollamada 5 minutos antes',
      needAssistance: '¿Necesitas ayuda?',
      supportText:
        'Si tienes alguna pregunta o necesitas ayuda, ponte en contacto con nuestro equipo.',
      footerText:
        'Si tienes alguna pregunta o necesitas cambiar tu cita, ponte en contacto con nuestro equipo de atención al cliente.',
    },
  };

  // `locale` is narrowed to AppointmentReminderLocale ('en' | 'pt'), so this
  // lookup is exhaustive — no runtime fallback needed.
  const t = translations[locale];

  return (
    <EmailLayout
      subject={t.subject}
      previewText={t.previewText}
      headerVariant="branded"
      footerVariant="default"
      locale={locale satisfies SupportedLocale}
    >
      {/* Premium Header Banner */}
      <Section style={ELEVA_CARD_STYLES.branded}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading1,
            margin: '0 0 8px 0',
            textAlign: 'center' as const,
          }}
        >
          {t.title}
        </Heading>
        <Text
          style={{
            ...ELEVA_TEXT_STYLES.bodyRegular,
            margin: '0',
            textAlign: 'center' as const,
            fontWeight: ELEVA_TYPOGRAPHY.weights.medium,
          }}
        >
          {safeAppointmentType}
        </Text>
      </Section>

      {/* Greeting */}
      <Section style={{ margin: '32px 0' }}>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyLarge, margin: '0 0 16px 0' }}>{t.greeting}</Text>
      </Section>

      {/* Appointment Details */}
      <Section style={ELEVA_CARD_STYLES.success}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading3,
            margin: '0 0 24px 0',
          }}
        >
          {safeAppointmentType}
        </Heading>

        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <tbody>
            {/* Skip the expert row when only the neutral fallback is available
                — the row would just say "Your Expert" verbatim, which is no
                more informative than no row at all. Consistent with the
                conditional rendering of date / time / duration rows below. */}
            {expertName && (
              <tr>
                <td style={createTableCellStyle(true)}>{t.yourExpert}:</td>
                <td
                  style={{ ...createTableCellStyle(false, 'right'), color: ELEVA_COLORS.primary }}
                >
                  {expertName}
                </td>
              </tr>
            )}
            {appointmentDate && (
              <tr>
                <td style={createTableCellStyle(true)}>{t.date}:</td>
                <td style={createTableCellStyle(false, 'right')}>{appointmentDate}</td>
              </tr>
            )}
            {appointmentTime && (
              <tr>
                <td style={createTableCellStyle(true)}>{t.time}:</td>
                <td style={createTableCellStyle(false, 'right')}>{appointmentTime}</td>
              </tr>
            )}
            {duration > 0 && (
              <tr>
                <td style={createTableCellStyle(true)}>{t.duration}:</td>
                <td style={createTableCellStyle(false, 'right')}>
                  {duration} {t.minutes}
                </td>
              </tr>
            )}
            {timezone && (
              <tr>
                <td style={createTableCellStyle(true)}>{t.timezoneLabel}:</td>
                <td style={createTableCellStyle(false, 'right')}>{timezone}</td>
              </tr>
            )}
          </tbody>
        </table>

        {meetingLink && (
          <Section style={{ textAlign: 'center', marginTop: '24px' }}>
            <EmailButton href={meetingLink} variant="primary" size="lg">
              {t.joinVideoCall}
            </EmailButton>
          </Section>
        )}
      </Section>

      {/* How to Prepare (the client's checklist) */}
      {!isExpert && (
        <Section style={ELEVA_CARD_STYLES.default}>
          <Heading
            style={{
              ...ELEVA_TEXT_STYLES.heading3,
              margin: '0 0 20px 0',
              color: ELEVA_COLORS.primary,
            }}
          >
            {t.howToPrepare}
          </Heading>
          <Text style={ELEVA_TEXT_STYLES.listItem}>
            • <strong style={{ color: ELEVA_COLORS.primary }}>{t.prepareItem1}</strong>
          </Text>
          <Text style={ELEVA_TEXT_STYLES.listItem}>
            • <strong style={{ color: ELEVA_COLORS.primary }}>{t.prepareItem2}</strong>
          </Text>
          <Text style={ELEVA_TEXT_STYLES.listItem}>
            • <strong style={{ color: ELEVA_COLORS.primary }}>{t.prepareItem3}</strong>
          </Text>
          <Text style={ELEVA_TEXT_STYLES.listItem}>
            • <strong style={{ color: ELEVA_COLORS.primary }}>{t.prepareItem4}</strong>
          </Text>
        </Section>
      )}

      {/* Need Assistance */}
      <Section
        style={{
          textAlign: 'center' as const,
          margin: '32px 0',
          padding: '20px',
          backgroundColor: ELEVA_COLORS.surface,
          borderRadius: '8px',
        }}
      >
        <Text
          style={{
            ...ELEVA_TEXT_STYLES.bodyRegular,
            margin: '0',
          }}
        >
          <strong style={{ color: ELEVA_COLORS.primary }}>{t.needAssistance}</strong>
          <br />
          {t.supportText}
        </Text>
      </Section>

      <Hr style={ELEVA_TEXT_STYLES.divider} />

      <Text
        style={{
          ...ELEVA_TEXT_STYLES.bodySmall,
          textAlign: 'center' as const,
          color: ELEVA_COLORS.neutral.medium,
        }}
      >
        {t.footerText}
      </Text>
    </EmailLayout>
  );
};

export default AppointmentReminderEmail;

// Sample data for React Email preview
AppointmentReminderEmail.PreviewProps = {
  patientName: 'João Silva',
  expertName: 'Dr. Maria Santos',
  appointmentDate: 'Monday, February 19, 2024',
  appointmentTime: '2:30 PM - 3:30 PM',
  timezone: 'Europe/Lisbon',
  duration: 60,
  appointmentType: 'Consulta de Cardiologia',
  meetingLink: 'https://meet.google.com/abc-defg-hij',
  locale: 'en',
} as AppointmentReminderEmailProps;
