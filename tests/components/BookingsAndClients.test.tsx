import {
  AppointmentCard,
  type BookingCardView,
} from '@/components/features/appointments/AppointmentCard';
import type { ClientRow } from '@/components/features/clients/client-list-state';
import {
  ClientDetailView,
  type ClientDetailViewModel,
} from '@/components/features/clients/ClientDetailView';
import { ClientsList } from '@/components/features/clients/ClientsList';
import { describe, it } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

// The cancel dialogs call server actions (Stripe, database); stubs are enough here.
jest.mock('@/components/features/cancellations/CancelSessionDialog', () => ({
  CancelSessionDialog: ({ clientName }: { clientName: string }) => (
    <button type="button">Cancel session with {clientName}</button>
  ),
}));
jest.mock('@/components/features/cancellations/CancelPackDialog', () => ({
  CancelPackDialog: ({ clientName }: { clientName: string }) => (
    <button type="button">Cancel pack of {clientName}</button>
  ),
}));

// The notes dialog loads Tiptap on demand; a stub is enough here.
jest.mock('@/components/features/appointments/RecordDialog', () => ({
  RecordDialog: ({ guestName }: { guestName: string }) => (
    <button type="button">Notes for {guestName}</button>
  ),
}));
jest.mock('@/components/features/booking/PrivateBookingLinkDialog', () => ({
  PrivateBookingLinkDialog: ({ trigger }: { trigger: React.ReactNode }) => trigger,
}));

const NOW = new Date('2026-06-09T12:00:00.000Z').getTime();

const session: BookingCardView = {
  kind: 'session',
  id: 'm1',
  startTime: new Date('2026-06-10T09:00:00.000Z'),
  clientHref: '/appointments/patients/abc123abc123',
  title: 'Ana Silva',
  guestEmail: 'ana@example.com',
  guestPhone: '+351 912 345 678',
  serviceName: 'First session',
  dateBlock: { weekday: 'Wed', day: '10', month: 'Jun' },
  dateLabel: 'Wednesday, 10 June 2026',
  timeRange: '10:00 – 11:00',
  relative: 'tomorrow',
  payment: 'awaiting_payment',
  meetingUrl: 'https://meet.example.com/1',
  guestNotes: 'Back pain since March',
  invoiceData: null,
  ended: false,
  cancellable: false,
  expiresAt: null,
  heldUntilLabel: null,
};

describe('AppointmentCard', () => {
  it('offers the invoice data on a paid session only', () => {
    const invoiceData = {
      kind: 'session' as const,
      clientName: 'Ana Silva',
      taxId: '123456789',
      paymentName: null,
      address: null,
      serviceName: 'First session',
      date: '2026-06-10',
      amount: '€60.00',
      refunded: null,
    };
    const { rerender } = render(
      <AppointmentCard
        booking={{ ...session, payment: 'paid', invoiceData }}
        serverNow={NOW}
        timeZone="Europe/Lisbon"
      />,
    );
    expect(screen.getByRole('button', { name: 'Invoice data for Ana Silva' })).toBeTruthy();

    rerender(<AppointmentCard booking={session} serverNow={NOW} timeZone="Europe/Lisbon" />);
    expect(screen.queryByRole('button', { name: /^Invoice data/ })).toBeNull();
  });

  it('shows the session with a human payment label, contact, notes and actions', () => {
    render(<AppointmentCard booking={session} serverNow={NOW} timeZone="Europe/Lisbon" />);

    expect(screen.getByRole('link', { name: 'Ana Silva' })).toHaveAttribute(
      'href',
      '/appointments/patients/abc123abc123',
    );
    expect(screen.getByText('Awaiting payment')).toBeInTheDocument();
    expect(screen.queryByText('pending')).not.toBeInTheDocument();
    expect(screen.getByText('ana@example.com')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '+351 912 345 678' })).toHaveAttribute(
      'href',
      'tel:+351912345678',
    );
    expect(screen.getByText('Back pain since March')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Join meeting' })).toHaveAttribute(
      'href',
      'https://meet.example.com/1',
    );
    expect(screen.getByRole('button', { name: 'Notes for Ana Silva' })).toBeInTheDocument();
  });

  it('hides Join for a session that has ended', () => {
    render(
      <AppointmentCard
        booking={{ ...session, ended: true, payment: 'paid' }}
        serverNow={NOW}
        timeZone="Europe/Lisbon"
      />,
    );
    expect(screen.getByText('Paid')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Join meeting' })).not.toBeInTheDocument();
  });

  it('offers cancelling only an upcoming session that is still happening', () => {
    const { rerender } = render(
      <AppointmentCard
        booking={{ ...session, payment: 'paid', cancellable: true }}
        serverNow={NOW}
        timeZone="Europe/Lisbon"
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Cancel session with Ana Silva' }),
    ).toBeInTheDocument();

    rerender(
      <AppointmentCard
        booking={{ ...session, payment: 'cancelled', cancellable: true }}
        serverNow={NOW}
        timeZone="Europe/Lisbon"
      />,
    );
    expect(screen.queryByRole('button', { name: /Cancel session/ })).not.toBeInTheDocument();

    rerender(
      <AppointmentCard
        booking={{ ...session, payment: 'paid', cancellable: false }}
        serverNow={NOW}
        timeZone="Europe/Lisbon"
      />,
    );
    expect(screen.queryByRole('button', { name: /Cancel session/ })).not.toBeInTheDocument();
  });

  it('shows a Multibanco hold with the time left', () => {
    // The countdown reads the real clock once mounted.
    const now = Date.now();
    render(
      <AppointmentCard
        booking={{
          ...session,
          kind: 'reservation',
          title: 'bruno@example.com',
          guestEmail: 'bruno@example.com',
          guestPhone: null,
          payment: null,
          meetingUrl: null,
          guestNotes: null,
          expiresAt: now + 5.5 * 60 * 60 * 1000,
          heldUntilLabel: 'Tue, 9 Jun, 18:30',
        }}
        serverNow={now}
        timeZone="Europe/Lisbon"
      />,
    );

    expect(screen.getByText('Awaiting Multibanco payment')).toBeInTheDocument();
    expect(screen.getByText('Expires in 5 hours')).toBeInTheDocument();
    expect(screen.getByText(/held until Tue, 9 Jun, 18:30/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Notes/ })).not.toBeInTheDocument();
  });
});

const row = (overrides: Partial<ClientRow>): ClientRow => ({
  id: 'abc123abc123',
  name: 'Ana Silva',
  email: 'ana@example.com',
  phone: '+351 912 345 678',
  initials: 'AS',
  sessionsCount: 3,
  upcomingCount: 1,
  packSessionsLeft: 2,
  next: { label: 'Wed, 10 Jun, 10:00', relative: 'tomorrow' },
  lastLabel: '1 Jun 2026',
  clientPaid: 21000,
  clientPaidLabel: '€210.00',
  nextAt: NOW + 1,
  lastActivityAt: NOW - 1,
  ...overrides,
});

describe('ClientsList', () => {
  it('shows the empty state when there are no clients', () => {
    render(<ClientsList rows={[]} />);
    expect(screen.getByRole('heading', { name: 'No clients yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Create an event/ })).toHaveAttribute(
      'href',
      '/booking/events/new',
    );
  });

  it('lists clients, filters and searches', () => {
    render(
      <ClientsList
        rows={[
          row({}),
          row({
            id: 'def456def456',
            name: 'Bruno Costa',
            email: 'bruno@example.com',
            phone: null,
            upcomingCount: 0,
            packSessionsLeft: 0,
            next: null,
            nextAt: null,
          }),
        ]}
      />,
    );

    expect(screen.getAllByText('2 pack sessions left').length).toBeGreaterThan(0);
    expect(screen.getByText(/2 clients\./)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Coming up/ }));
    expect(screen.queryAllByText('Bruno Costa')).toHaveLength(0);
    expect(screen.getByText(/Showing 1 of 2 clients\./)).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search clients' }), {
      target: { value: 'zzz' },
    });
    expect(screen.getByRole('heading', { name: 'No matching clients' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));
    expect(screen.getAllByText('Bruno Costa').length).toBeGreaterThan(0);
  });
});

describe('ClientDetailView', () => {
  const client: ClientDetailViewModel = {
    name: 'Ana Silva',
    email: 'ana@example.com',
    phone: null,
    initials: 'AS',
    clientSinceLabel: '1 May 2026',
    sessionsCount: 2,
    upcomingCount: 0,
    clientPaidLabel: '€210.00',
    youEarnedLabel: '€178.50',
    inBankLabel: '€0.00',
    packSessionsLeft: 0,
    activePacksCount: 0,
    upcoming: [],
    past: [
      {
        id: 'm1',
        startTime: new Date('2026-06-01T09:00:00.000Z'),
        dateBlock: { weekday: 'Mon', day: '1', month: 'Jun', year: '2026' },
        timeRange: '10:00 – 11:00',
        relative: '8 days ago',
        serviceName: 'First session',
        payment: 'paid',
        clientPaidLabel: '€60.00',
        youEarnLabel: '€51.00',
        earningsStatus: 'scheduled',
        meetingUrl: null,
        guestNotes: null,
        invoiceData: null,
      },
    ],
    packs: [
      {
        id: 'pp1',
        name: '3 sessions',
        status: 'used_up',
        sessionsUsed: 3,
        sessionsTotal: 3,
        sessionsLeft: 0,
        purchasedLabel: '1 May 2026',
        expiresLabel: null,
        clientPaidLabel: '€150.00',
        invoiceData: null,
      },
    ],
    booking: null,
    timeZone: 'Europe/Lisbon',
    invoiceDataUnavailable: false,
  };

  it('shows the client with stats, sessions and packs', () => {
    render(<ClientDetailView client={client} />);

    expect(screen.getByRole('heading', { level: 1, name: /Ana Silva/ })).toBeInTheDocument();
    expect(screen.getByText('Client since 1 May 2026')).toBeInTheDocument();
    expect(screen.getByText('None coming up')).toBeInTheDocument();
    expect(screen.getByText('No sessions coming up.')).toBeInTheDocument();
    expect(screen.getByText('Waiting for the session')).toBeInTheDocument();
    expect(screen.getByText('Client paid €60.00 · You earn €51.00')).toBeInTheDocument();
    expect(screen.getByText('Used up')).toBeInTheDocument();
    expect(screen.getByText('3 of 3 used')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All clients' })).toHaveAttribute(
      'href',
      '/appointments/patients',
    );
  });

  it('keeps the invoice data of a refunded session, without its other actions', () => {
    const invoiceData = {
      kind: 'session' as const,
      clientName: 'Ana Silva',
      taxId: '123456789',
      paymentName: null,
      address: null,
      serviceName: 'First session',
      date: '2026-06-01',
      amount: '€60.00',
      refunded: '€60.00',
    };
    render(
      <ClientDetailView
        client={{
          ...client,
          past: [{ ...client.past[0], payment: 'refunded', invoiceData }],
          invoiceDataUnavailable: true,
        }}
      />,
    );

    // The expert may owe a credit note: the data stays one click away.
    expect(screen.getByRole('button', { name: 'Invoice data for Ana Silva' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /notes/i })).not.toBeInTheDocument();
    // And a failed load is said, not hidden.
    expect(
      screen.getByText(
        "The clients' invoice data couldn't be loaded. Reload the page to try again.",
      ),
    ).toBeInTheDocument();
  });
});
