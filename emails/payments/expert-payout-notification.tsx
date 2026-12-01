import * as React from 'react';
import { EmailButton, EmailLayout } from '@/components/emails';
import {
  cleanEmailName,
  formatEmailAmount,
  normalizeLocale,
  type SupportedLocale,
} from '@/emails/utils/i18n';
import { Heading, Hr, Section, Text } from '@react-email/components';

// Eleva Care Brand Colors (Premium Healthcare Design System)
const ELEVA_COLORS = {
  primary: '#006D77', // Eleva Primary Teal
  primaryLight: '#00A8B8', // Enhanced contrast for dark themes
  secondary: '#F0FDFF', // Secondary Light Teal
  success: '#22C55E', // Success Green
  warning: '#F59E0B', // Warning Yellow
  error: '#EF4444', // Error Red
  neutral: {
    dark: '#4A5568', // Neutral Dark (Body text)
    light: '#718096', // Neutral Light (Secondary text)
    extraLight: '#F7FAFC', // Extra light for backgrounds
  },
  background: '#F9FAFB', // Main background
  surface: '#FFFFFF', // Surface color
  border: '#E2E8F0', // Border color
} as const;

// Eleva Care Typography System
const ELEVA_TYPOGRAPHY = {
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  headings: {
    h1: { fontSize: '28px', fontWeight: '600', lineHeight: '1.2' },
    h2: { fontSize: '24px', fontWeight: '600', lineHeight: '1.3' },
    h3: { fontSize: '20px', fontWeight: '600', lineHeight: '1.4' },
  },
  body: {
    large: { fontSize: '18px', lineHeight: '1.6' },
    regular: { fontSize: '16px', lineHeight: '1.6' },
    small: { fontSize: '14px', lineHeight: '1.5' },
  },
} as const;

interface ExpertPayoutNotificationProps {
  expertName?: string;
  payoutAmount?: string;
  currency?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  clientName?: string;
  serviceName?: string;
  payoutId?: string;
  expectedArrivalDate?: string;
  bankLastFour?: string;
  dashboardUrl?: string;
  supportUrl?: string;
  /** Email language (en / pt / br / es). */
  locale?: string;
  /** @deprecated Same as `locale` (kept for older callers). */
  _locale?: string;
}

type PayoutCopy = {
  subject: (amount: string, client: string) => string;
  previewWithDate: (date: string) => string;
  previewNoDate: string;
  previewArrival: (date: string) => string;
  bannerTitle: string;
  bannerText: string;
  hello: (name: string) => string;
  introWithClient: [string, string];
  introNoClient: string;
  payoutDetails: string;
  payoutAmount: string;
  service: string;
  appointmentDate: string;
  appointmentTime: string;
  client: string;
  bankInfo: string;
  destination: string;
  expectedArrival: string;
  payoutId: string;
  note: string;
  noteText: string;
  dashboardCta: string;
  supportCta: string;
  whatsNext: string;
  trackTitle: string;
  trackByDate: (date: string) => string;
  trackDefault: string;
  historyTitle: string;
  historyText: string;
  questionsTitle: string;
  questionsText: string;
  thanks: string;
  dedication: string;
};

const COPY: Record<SupportedLocale, PayoutCopy> = {
  en: {
    subject: (amount, client) =>
      client ? `Payout sent: ${amount} for your session with ${client}` : `Payout sent: ${amount}`,
    previewWithDate: (date) =>
      `Your earnings from the session on ${date} have been sent to your bank account.`,
    previewNoDate: 'Your earnings have been sent to your bank account.',
    previewArrival: (date) => ` Expected arrival: ${date}.`,
    bannerTitle: 'Payout Sent Successfully!',
    bannerText: 'Your earnings have been sent to your bank account',
    hello: (name) => (name ? `Hello ${name}!` : 'Hello!'),
    introWithClient: [
      'Great news! Your earnings from the session with',
      'have been processed and sent to your bank account.',
    ],
    introNoClient: 'Great news! Your earnings have been processed and sent to your bank account.',
    payoutDetails: 'Payout Details',
    payoutAmount: 'Payout Amount:',
    service: 'Service:',
    appointmentDate: 'Session Date:',
    appointmentTime: 'Session Time:',
    client: 'Client:',
    bankInfo: 'Bank Transfer Information',
    destination: 'Destination Account:',
    expectedArrival: 'Expected Arrival:',
    payoutId: 'Payout ID:',
    note: 'Note:',
    noteText: 'Bank processing times may vary. Most transfers arrive within 1-2 business days.',
    dashboardCta: 'View Earnings Dashboard',
    supportCta: 'Contact Support',
    whatsNext: "What's Next?",
    trackTitle: 'Track your transfer:',
    trackByDate: (date) => `The funds should appear in your bank account by ${date}`,
    trackDefault: 'The funds should appear in your bank account within 1-2 business days',
    historyTitle: 'View earnings history:',
    historyText: 'Check your dashboard for detailed earnings reports',
    questionsTitle: 'Questions?',
    questionsText: 'Our support team is here to help with any payout inquiries',
    thanks: 'Thank you for providing excellent care through Eleva!',
    dedication:
      'Your dedication to helping patients makes a real difference in the healthcare community.',
  },
  pt: {
    subject: (amount, client) =>
      client
        ? `Transferência enviada: ${amount} pela sessão com ${client}`
        : `Transferência enviada: ${amount}`,
    previewWithDate: (date) =>
      `Os seus ganhos da sessão de ${date} foram enviados para a sua conta bancária.`,
    previewNoDate: 'Os seus ganhos foram enviados para a sua conta bancária.',
    previewArrival: (date) => ` Chegada prevista: ${date}.`,
    bannerTitle: 'Transferência enviada com sucesso!',
    bannerText: 'Os seus ganhos foram enviados para a sua conta bancária',
    hello: (name) => (name ? `Olá ${name}!` : 'Olá!'),
    introWithClient: [
      'Boas notícias! Os seus ganhos da sessão com',
      'foram processados e enviados para a sua conta bancária.',
    ],
    introNoClient:
      'Boas notícias! Os seus ganhos foram processados e enviados para a sua conta bancária.',
    payoutDetails: 'Detalhes da transferência',
    payoutAmount: 'Valor transferido:',
    service: 'Serviço:',
    appointmentDate: 'Data da sessão:',
    appointmentTime: 'Hora da sessão:',
    client: 'Cliente:',
    bankInfo: 'Transferência bancária',
    destination: 'Conta de destino:',
    expectedArrival: 'Chegada prevista:',
    payoutId: 'ID da transferência:',
    note: 'Nota:',
    noteText:
      'Os prazos de processamento bancário podem variar. A maioria das transferências chega no prazo de 1 a 2 dias úteis.',
    dashboardCta: 'Ver painel de ganhos',
    supportCta: 'Contactar o apoio',
    whatsNext: 'E agora?',
    trackTitle: 'Acompanhe a transferência:',
    trackByDate: (date) => `O valor deverá chegar à sua conta bancária até ${date}`,
    trackDefault: 'O valor deverá chegar à sua conta bancária no prazo de 1 a 2 dias úteis',
    historyTitle: 'Histórico de ganhos:',
    historyText: 'Consulte o seu painel para ver relatórios detalhados dos seus ganhos',
    questionsTitle: 'Dúvidas?',
    questionsText: 'A nossa equipa de apoio está disponível para qualquer questão sobre pagamentos',
    thanks: 'Obrigado pelo excelente acompanhamento que presta através da Eleva!',
    dedication: 'A sua dedicação aos pacientes faz uma diferença real na área da saúde.',
  },
  br: {
    subject: (amount, client) =>
      client
        ? `Repasse enviado: ${amount} pela sessão com ${client}`
        : `Repasse enviado: ${amount}`,
    previewWithDate: (date) =>
      `Seus ganhos da sessão de ${date} foram enviados para sua conta bancária.`,
    previewNoDate: 'Seus ganhos foram enviados para sua conta bancária.',
    previewArrival: (date) => ` Previsão de chegada: ${date}.`,
    bannerTitle: 'Repasse enviado com sucesso!',
    bannerText: 'Seus ganhos foram enviados para sua conta bancária',
    hello: (name) => (name ? `Olá, ${name}!` : 'Olá!'),
    introWithClient: [
      'Boa notícia! Seus ganhos da sessão com',
      'foram processados e enviados para sua conta bancária.',
    ],
    introNoClient: 'Boa notícia! Seus ganhos foram processados e enviados para sua conta bancária.',
    payoutDetails: 'Detalhes do repasse',
    payoutAmount: 'Valor do repasse:',
    service: 'Serviço:',
    appointmentDate: 'Data da sessão:',
    appointmentTime: 'Horário da sessão:',
    client: 'Cliente:',
    bankInfo: 'Transferência bancária',
    destination: 'Conta de destino:',
    expectedArrival: 'Previsão de chegada:',
    payoutId: 'ID do repasse:',
    note: 'Observação:',
    noteText:
      'Os prazos de processamento bancário podem variar. A maioria das transferências cai em 1 a 2 dias úteis.',
    dashboardCta: 'Ver painel de ganhos',
    supportCta: 'Falar com o suporte',
    whatsNext: 'E agora?',
    trackTitle: 'Acompanhe a transferência:',
    trackByDate: (date) => `O valor deve cair na sua conta até ${date}`,
    trackDefault: 'O valor deve cair na sua conta em 1 a 2 dias úteis',
    historyTitle: 'Histórico de ganhos:',
    historyText: 'Confira seu painel para ver relatórios detalhados dos seus ganhos',
    questionsTitle: 'Dúvidas?',
    questionsText: 'Nossa equipe de suporte está à disposição para qualquer dúvida sobre repasses',
    thanks: 'Obrigado por oferecer um atendimento excelente pela Eleva!',
    dedication: 'Sua dedicação aos pacientes faz uma diferença real na área da saúde.',
  },
  es: {
    subject: (amount, client) =>
      client
        ? `Transferencia enviada: ${amount} por tu sesión con ${client}`
        : `Transferencia enviada: ${amount}`,
    previewWithDate: (date) =>
      `Tus ganancias de la sesión del ${date} se han enviado a tu cuenta bancaria.`,
    previewNoDate: 'Tus ganancias se han enviado a tu cuenta bancaria.',
    previewArrival: (date) => ` Ingreso previsto: ${date}.`,
    bannerTitle: '¡Transferencia enviada correctamente!',
    bannerText: 'Tus ganancias se han enviado a tu cuenta bancaria',
    hello: (name) => (name ? `¡Hola, ${name}!` : '¡Hola!'),
    introWithClient: [
      '¡Buenas noticias! Tus ganancias de la sesión con',
      'se han procesado y enviado a tu cuenta bancaria.',
    ],
    introNoClient:
      '¡Buenas noticias! Tus ganancias se han procesado y enviado a tu cuenta bancaria.',
    payoutDetails: 'Detalles de la transferencia',
    payoutAmount: 'Importe transferido:',
    service: 'Servicio:',
    appointmentDate: 'Fecha de la sesión:',
    appointmentTime: 'Hora de la sesión:',
    client: 'Cliente:',
    bankInfo: 'Transferencia bancaria',
    destination: 'Cuenta de destino:',
    expectedArrival: 'Ingreso previsto:',
    payoutId: 'ID de la transferencia:',
    note: 'Nota:',
    noteText:
      'Los plazos de los bancos pueden variar. La mayoría de las transferencias llegan en 1 o 2 días laborables.',
    dashboardCta: 'Ver panel de ganancias',
    supportCta: 'Contactar con soporte',
    whatsNext: '¿Y ahora qué?',
    trackTitle: 'Seguimiento de la transferencia:',
    trackByDate: (date) => `El dinero debería llegar a tu cuenta bancaria, como tarde, el ${date}`,
    trackDefault: 'El dinero debería llegar a tu cuenta bancaria en 1 o 2 días laborables',
    historyTitle: 'Historial de ganancias:',
    historyText: 'Consulta tu panel para ver informes detallados de tus ganancias',
    questionsTitle: '¿Preguntas?',
    questionsText:
      'Nuestro equipo de soporte está aquí para ayudarte con cualquier duda sobre pagos',
    thanks: '¡Gracias por ofrecer una atención excelente a través de Eleva!',
    dedication: 'Tu dedicación a tus pacientes marca la diferencia en el ámbito de la salud.',
  },
};

function payoutAmountLabel(amount: string, currency: string, lang: SupportedLocale): string {
  return formatEmailAmount(amount, currency, lang) || `${currency} ${amount}`;
}

/** Subject of the expert's payout email (en / pt / br / es). */
export function expertPayoutNotificationSubject({
  payoutAmount,
  currency,
  clientName,
  locale,
}: {
  payoutAmount: string;
  currency?: string | null;
  clientName?: string | null;
  locale?: string | null;
}): string {
  const lang = normalizeLocale(locale);
  return COPY[lang].subject(
    payoutAmountLabel(payoutAmount, currency || 'EUR', lang),
    cleanEmailName(clientName),
  );
}

// Neutral fallbacks — realistic samples live only in PreviewProps below.
// See plan: fix_fake_email_content_bug.
export const ExpertPayoutNotificationEmail = ({
  expertName: rawExpertName = '',
  payoutAmount = '0.00',
  currency = 'EUR',
  appointmentDate = '',
  appointmentTime = '',
  clientName: rawClientName = '',
  serviceName: rawServiceName = '',
  payoutId = '',
  expectedArrivalDate = '',
  bankLastFour = '',
  dashboardUrl = 'https://eleva.care/dashboard/earnings',
  supportUrl = 'https://eleva.care/support',
  locale,
  _locale,
}: ExpertPayoutNotificationProps) => {
  const lang = normalizeLocale(locale ?? _locale);
  const t = COPY[lang];
  const expertName = cleanEmailName(rawExpertName);
  const clientName = cleanEmailName(rawClientName);
  const serviceName = rawServiceName.trim();
  const amountLabel = payoutAmountLabel(payoutAmount, currency, lang);
  const subject = expertPayoutNotificationSubject({
    payoutAmount,
    currency,
    clientName,
    locale: lang,
  });
  // Build the preview conditionally so empty appointmentDate /
  // expectedArrivalDate don't leave dangling clauses in the inbox preview.
  const appointmentSnippet = appointmentDate ? t.previewWithDate(appointmentDate) : t.previewNoDate;
  const arrivalSnippet = expectedArrivalDate ? t.previewArrival(expectedArrivalDate) : '';
  const previewText = `${appointmentSnippet}${arrivalSnippet}`;

  return (
    <EmailLayout
      subject={subject}
      previewText={previewText}
      headerVariant="branded"
      footerVariant="default"
      locale={lang}
    >
      {/* Premium Success Banner - Eleva Brand Colors */}
      <Section
        style={{
          backgroundColor: ELEVA_COLORS.secondary,
          border: `1px solid ${ELEVA_COLORS.primary}`,
          padding: '24px',
          borderRadius: '12px',
          margin: '24px 0',
          textAlign: 'center' as const,
        }}
      >
        <Heading
          style={{
            ...ELEVA_TYPOGRAPHY.headings.h2,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            margin: '0 0 12px 0',
            color: ELEVA_COLORS.primary,
          }}
        >
          {t.bannerTitle}
        </Heading>
        <Text
          style={{
            ...ELEVA_TYPOGRAPHY.body.regular,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            color: ELEVA_COLORS.primary,
            margin: '0',
            fontWeight: '500',
          }}
        >
          {t.bannerText}
        </Text>
      </Section>

      {/* Premium Personal Greeting */}
      <Section style={{ margin: '32px 0' }}>
        <Heading
          style={{
            ...ELEVA_TYPOGRAPHY.headings.h1,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            margin: '0 0 16px 0',
            color: ELEVA_COLORS.neutral.dark,
          }}
        >
          {t.hello(expertName)}
        </Heading>
        <Text
          style={{
            ...ELEVA_TYPOGRAPHY.body.large,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            color: ELEVA_COLORS.neutral.dark,
            margin: '0 0 16px 0',
          }}
        >
          {clientName ? (
            <>
              {t.introWithClient[0]}{' '}
              <strong style={{ color: ELEVA_COLORS.primary }}>{clientName}</strong>{' '}
              {t.introWithClient[1]}
            </>
          ) : (
            t.introNoClient
          )}
        </Text>
      </Section>

      {/* Premium Payout Summary - Enhanced Eleva Design */}
      <Section
        style={{
          backgroundColor: ELEVA_COLORS.surface,
          border: `1px solid ${ELEVA_COLORS.border}`,
          padding: '28px',
          borderRadius: '12px',
          margin: '24px 0',
          boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1)',
        }}
      >
        <Heading
          style={{
            ...ELEVA_TYPOGRAPHY.headings.h3,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            margin: '0 0 24px 0',
            color: ELEVA_COLORS.primary,
            borderBottom: `2px solid ${ELEVA_COLORS.secondary}`,
            paddingBottom: '12px',
          }}
        >
          {t.payoutDetails}
        </Heading>

        <table style={{ width: '100%', borderCollapse: 'collapse' as const }}>
          <tr>
            <td
              style={{
                padding: '12px 0',
                fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                color: ELEVA_COLORS.neutral.light,
                fontWeight: '500',
              }}
            >
              {t.payoutAmount}
            </td>
            <td
              style={{
                padding: '12px 0',
                fontSize: '20px',
                fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                fontWeight: '700',
                color: ELEVA_COLORS.success,
                textAlign: 'right' as const,
              }}
            >
              {amountLabel}
            </td>
          </tr>
          {serviceName && (
            <tr>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.neutral.light,
                  fontWeight: '500',
                }}
              >
                {t.service}
              </td>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.neutral.dark,
                  textAlign: 'right' as const,
                  fontWeight: '600',
                }}
              >
                {serviceName}
              </td>
            </tr>
          )}
          {appointmentDate && (
            <tr>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.neutral.light,
                  fontWeight: '500',
                }}
              >
                {t.appointmentDate}
              </td>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.neutral.dark,
                  textAlign: 'right' as const,
                  fontWeight: '600',
                }}
              >
                {appointmentDate}
              </td>
            </tr>
          )}
          {appointmentTime && (
            <tr>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.neutral.light,
                  fontWeight: '500',
                }}
              >
                {t.appointmentTime}
              </td>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.neutral.dark,
                  textAlign: 'right' as const,
                  fontWeight: '600',
                }}
              >
                {appointmentTime}
              </td>
            </tr>
          )}
          {clientName && (
            <tr>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.neutral.light,
                  fontWeight: '500',
                }}
              >
                {t.client}
              </td>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.primary,
                  textAlign: 'right' as const,
                  fontWeight: '600',
                }}
              >
                {clientName}
              </td>
            </tr>
          )}
        </table>
      </Section>

      {/* Premium Bank Transfer Details - Eleva Branded */}
      <Section
        style={{
          backgroundColor: ELEVA_COLORS.secondary,
          border: `1px solid ${ELEVA_COLORS.primary}`,
          padding: '28px',
          borderRadius: '12px',
          margin: '24px 0',
        }}
      >
        <Heading
          style={{
            ...ELEVA_TYPOGRAPHY.headings.h3,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            margin: '0 0 24px 0',
            color: ELEVA_COLORS.primary,
            borderBottom: `2px solid ${ELEVA_COLORS.primary}`,
            paddingBottom: '12px',
          }}
        >
          {t.bankInfo}
        </Heading>

        <table style={{ width: '100%', borderCollapse: 'collapse' as const }}>
          {bankLastFour && (
            <tr>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.primary,
                  fontWeight: '500',
                }}
              >
                {t.destination}
              </td>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.neutral.dark,
                  textAlign: 'right' as const,
                  fontWeight: '600',
                }}
              >
                {bankLastFour}
              </td>
            </tr>
          )}
          {expectedArrivalDate && (
            <tr>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.primary,
                  fontWeight: '500',
                }}
              >
                {t.expectedArrival}
              </td>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  fontWeight: '700',
                  color: ELEVA_COLORS.success,
                  textAlign: 'right' as const,
                }}
              >
                {expectedArrivalDate}
              </td>
            </tr>
          )}
          {payoutId && (
            <tr>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.primary,
                  fontWeight: '500',
                }}
              >
                {t.payoutId}
              </td>
              <td
                style={{
                  padding: '12px 0',
                  fontSize: ELEVA_TYPOGRAPHY.body.small.fontSize,
                  fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
                  color: ELEVA_COLORS.neutral.light,
                  textAlign: 'right' as const,
                }}
              >
                {payoutId}
              </td>
            </tr>
          )}
        </table>

        <Text
          style={{
            ...ELEVA_TYPOGRAPHY.body.small,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            color: ELEVA_COLORS.primary,
            margin: '20px 0 0 0',
            fontStyle: 'italic',
            padding: '16px',
            backgroundColor: ELEVA_COLORS.surface,
            borderRadius: '8px',
            border: `1px solid ${ELEVA_COLORS.border}`,
          }}
        >
          <strong style={{ color: ELEVA_COLORS.primary }}>{t.note}</strong> {t.noteText}
        </Text>
      </Section>

      <Hr style={{ margin: '40px 0', borderColor: ELEVA_COLORS.border }} />

      {/* Premium Action Buttons - Eleva Branded */}
      <Section style={{ textAlign: 'center' as const, margin: '32px 0' }}>
        <EmailButton
          href={dashboardUrl}
          style={{
            backgroundColor: ELEVA_COLORS.primary,
            color: ELEVA_COLORS.surface,
            padding: '16px 32px',
            borderRadius: '8px',
            textDecoration: 'none',
            fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            fontWeight: '600',
            display: 'inline-block',
            margin: '0 8px 16px 8px',
            border: `2px solid ${ELEVA_COLORS.primary}`,
            transition: 'all 0.2s ease-in-out',
          }}
        >
          {t.dashboardCta}
        </EmailButton>

        <EmailButton
          href={supportUrl}
          style={{
            backgroundColor: ELEVA_COLORS.surface,
            color: ELEVA_COLORS.primary,
            padding: '16px 32px',
            borderRadius: '8px',
            textDecoration: 'none',
            fontSize: ELEVA_TYPOGRAPHY.body.regular.fontSize,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            fontWeight: '600',
            display: 'inline-block',
            margin: '0 8px 16px 8px',
            border: `2px solid ${ELEVA_COLORS.primary}`,
          }}
        >
          {t.supportCta}
        </EmailButton>
      </Section>

      {/* Premium Next Steps Section */}
      <Section style={{ margin: '32px 0' }}>
        <Heading
          style={{
            ...ELEVA_TYPOGRAPHY.headings.h3,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            margin: '0 0 20px 0',
            color: ELEVA_COLORS.primary,
          }}
        >
          {t.whatsNext}
        </Heading>

        {[
          {
            title: t.trackTitle,
            text: expectedArrivalDate ? t.trackByDate(expectedArrivalDate) : t.trackDefault,
          },
          {
            title: t.historyTitle,
            text: t.historyText,
          },
          {
            title: t.questionsTitle,
            text: t.questionsText,
          },
        ].map((item, index) => (
          <Text
            key={index}
            style={{
              ...ELEVA_TYPOGRAPHY.body.regular,
              fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
              color: ELEVA_COLORS.neutral.dark,
              margin: '0 0 16px 0',
              paddingLeft: '8px',
              borderLeft: `3px solid ${ELEVA_COLORS.secondary}`,
            }}
          >
            • <strong style={{ color: ELEVA_COLORS.primary }}>{item.title}</strong> {item.text}
          </Text>
        ))}
      </Section>

      {/* Premium Appreciation Message - Eleva Brand */}
      <Section
        style={{
          backgroundColor: ELEVA_COLORS.secondary,
          border: `2px solid ${ELEVA_COLORS.primary}`,
          padding: '28px',
          borderRadius: '12px',
          margin: '32px 0',
          textAlign: 'center' as const,
        }}
      >
        <Text
          style={{
            ...ELEVA_TYPOGRAPHY.body.large,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            color: ELEVA_COLORS.primary,
            margin: '0 0 12px 0',
            fontWeight: '700',
          }}
        >
          {t.thanks}
        </Text>
        <Text
          style={{
            ...ELEVA_TYPOGRAPHY.body.regular,
            fontFamily: ELEVA_TYPOGRAPHY.fontFamily,
            color: ELEVA_COLORS.neutral.dark,
            margin: '0',
            fontWeight: '500',
          }}
        >
          {t.dedication}
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default ExpertPayoutNotificationEmail;

// Sample data for React Email preview only — never used in production rendering.
ExpertPayoutNotificationEmail.PreviewProps = {
  expertName: 'Dr. Maria Santos',
  payoutAmount: '52.50',
  currency: 'EUR',
  appointmentDate: 'Monday, February 19, 2024',
  appointmentTime: '2:30 PM - 3:30 PM',
  clientName: 'João Silva',
  serviceName: 'Mental Health Consultation',
  payoutId: 'po_1ABCDEF2ghijklmn',
  expectedArrivalDate: 'February 21, 2024',
  bankLastFour: '••••4242',
  dashboardUrl: 'https://eleva.care/dashboard/earnings',
  supportUrl: 'https://eleva.care/support',
  locale: 'en',
} as ExpertPayoutNotificationProps;
