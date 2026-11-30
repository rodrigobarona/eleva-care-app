'use client';

import { AppointmentCard } from '@/components/features/appointments/AppointmentCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getIntlLocale } from '@/lib/i18n/utils';
import { formatCurrency, formatDayInZone } from '@/lib/utils/formatters';
import { ArrowLeft, Calendar, CalendarClock, CreditCard, History, Mail, User } from 'lucide-react';
import { useLocale } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { Suspense } from 'react';

/** How the client paid for one session (from /api/customers/[id]). */
type SessionPayment = 'paid' | 'awaiting_payment' | 'refunded' | 'failed' | 'free';

interface Session {
  id: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string | null;
  guestNotes: string | null;
  startTime: string;
  endTime: string;
  timezone: string;
  meetingUrl: string | null;
  eventName: string;
  payment: SessionPayment;
}

/** One client (amounts in cents). */
interface CustomerDetails {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  sessionsCount: number;
  nextSessionAt: string | null;
  lastSessionAt: string | null;
  firstSeenAt: string;
  clientPaid: number;
  youEarned: number;
  currency: string;
  sessions: Session[];
}

/** The payment badge on each session card. */
const PAYMENT_LABELS: Record<SessionPayment, string> = {
  paid: 'Paid',
  awaiting_payment: 'Awaiting payment',
  refunded: 'Refunded',
  failed: 'Payment failed',
  free: 'Free',
};

function CustomerDetailsContent() {
  const params = useParams();
  const customerId = params.id as string; // Now using the correct 'id' parameter
  const locale = getIntlLocale(useLocale());
  const [customer, setCustomer] = React.useState<CustomerDetails | null>(null);
  const [timezone, setTimezone] = React.useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const loadCustomerDetails = async () => {
      try {
        setIsLoading(true);

        // Use the new ID-based API endpoint
        const response = await fetch(`/api/customers/${customerId}`);

        if (!response.ok) {
          console.error(`API error: ${response.status} ${response.statusText}`);
          throw new Error(`Error fetching customer details: ${response.statusText}`);
        }

        const data = await response.json();

        if (data.error) {
          throw new Error(data.error);
        }

        setCustomer(data.customer);
        setTimezone(data.timezone);
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Failed to load customer details');
        console.error('Error loading customer details:', error);
      } finally {
        setIsLoading(false);
      }
    };

    loadCustomerDetails();
  }, [customerId]);

  if (isLoading) {
    return (
      <div className="container py-10">
        <div className="flex justify-center py-8">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-t-2 border-primary" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="container py-10">
        <div className="mb-6 flex items-center gap-4">
          <Link
            href="/appointments/patients"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Customers
          </Link>
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-destructive">Error</CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/appointments/patients">Return to Customers List</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!customer) {
    return (
      <div className="container py-10">
        <div className="mb-6 flex items-center gap-4">
          <Link
            href="/appointments/patients"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Customers
          </Link>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Customer Not Found</CardTitle>
            <CardDescription>
              The customer you&apos;re looking for doesn&apos;t exist or has been deleted.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/appointments/patients">Return to Customers List</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Sort appointments by date (newest first)
  const sortedAppointments = customer.sessions
    .map((session) => ({
      ...session,
      type: 'appointment' as const,
      startTime: new Date(session.startTime),
      endTime: new Date(session.endTime),
      meetingUrl: session.meetingUrl ?? undefined,
      guestNotes: session.guestNotes ?? undefined,
      stripePaymentStatus: PAYMENT_LABELS[session.payment],
    }))
    .sort((a, b) => {
      return new Date(b.startTime).getTime() - new Date(a.startTime).getTime();
    });

  // Group appointments by status
  const upcomingAppointments = sortedAppointments.filter(
    (appointment) => new Date(appointment.startTime) > new Date(),
  );

  const pastAppointments = sortedAppointments.filter(
    (appointment) => new Date(appointment.startTime) <= new Date(),
  );

  return (
    <div className="container py-10">
      <div className="mb-6 flex items-center gap-4">
        <Link
          href="/appointments/patients"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Customers
        </Link>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        {/* Customer Info Card */}
        <Card className="md:col-span-1">
          <CardHeader>
            <CardTitle>Customer Information</CardTitle>
            <CardDescription>Details about {customer.name || customer.email}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              <div className="flex items-center">
                <User className="mr-2 h-4 w-4 text-muted-foreground" />
                <span className="font-medium">{customer.name || 'Not provided'}</span>
              </div>

              <div className="flex items-center">
                <Mail className="mr-2 h-4 w-4 text-muted-foreground" />
                <span>{customer.email}</span>
              </div>

              {customer.phone && (
                <div className="flex items-center">
                  <span className="mr-2 text-muted-foreground">📱</span>
                  <span>{customer.phone}</span>
                </div>
              )}

              <div className="flex items-center">
                <Calendar className="mr-2 h-4 w-4 text-muted-foreground" />
                <span>
                  {customer.sessionsCount} session{customer.sessionsCount !== 1 ? 's' : ''}
                </span>
              </div>

              <div className="flex items-center">
                <CalendarClock className="mr-2 h-4 w-4 text-muted-foreground" />
                <span>
                  Next session:{' '}
                  {customer.nextSessionAt
                    ? formatDayInZone(customer.nextSessionAt, {
                        locale,
                        timeZone: timezone,
                        withTime: true,
                      })
                    : 'none booked'}
                </span>
              </div>

              <div className="flex items-center">
                <History className="mr-2 h-4 w-4 text-muted-foreground" />
                <span>
                  Last session:{' '}
                  {customer.lastSessionAt
                    ? formatDayInZone(customer.lastSessionAt, { locale, timeZone: timezone })
                    : 'none yet'}
                </span>
              </div>

              <div className="flex items-start">
                <CreditCard className="mr-2 mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <p>
                    Client paid: {formatCurrency(customer.clientPaid, customer.currency, locale)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    You earned {formatCurrency(customer.youEarned, customer.currency, locale)} ·{' '}
                    <Link href="/dashboard/earnings" className="underline-offset-4 hover:underline">
                      Earnings
                    </Link>
                  </p>
                </div>
              </div>

              <div className="mt-4 border-t pt-4 text-xs text-muted-foreground">
                <p>
                  Client since:{' '}
                  {formatDayInZone(customer.firstSeenAt, { locale, timeZone: timezone })}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Appointments Card */}
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>Appointments</CardTitle>
            <CardDescription>
              {customer.sessionsCount
                ? `${customer.sessionsCount} session${customer.sessionsCount !== 1 ? 's' : ''} with this client`
                : 'No sessions with this client yet'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {sortedAppointments.length > 0 ? (
              <Tabs defaultValue="all" className="w-full">
                <TabsList className="mb-4">
                  <TabsTrigger value="all">All ({sortedAppointments.length})</TabsTrigger>
                  <TabsTrigger value="upcoming">
                    Upcoming ({upcomingAppointments.length})
                  </TabsTrigger>
                  <TabsTrigger value="past">Past ({pastAppointments.length})</TabsTrigger>
                </TabsList>

                <TabsContent value="all">
                  <div className="space-y-4">
                    {sortedAppointments.map((appointment) => (
                      <AppointmentCard
                        key={appointment.id}
                        appointment={appointment}
                        customerId={customer.id}
                        expertTimezone={timezone}
                      />
                    ))}
                  </div>
                </TabsContent>

                <TabsContent value="upcoming">
                  <div className="space-y-4">
                    {upcomingAppointments.length > 0 ? (
                      upcomingAppointments.map((appointment) => (
                        <AppointmentCard
                          key={appointment.id}
                          appointment={appointment}
                          customerId={customer.id}
                          expertTimezone={timezone}
                        />
                      ))
                    ) : (
                      <div className="rounded-lg border border-dashed p-6 text-center">
                        <p className="text-muted-foreground">
                          No upcoming appointments with this customer.
                        </p>
                      </div>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="past">
                  <div className="space-y-4">
                    {pastAppointments.length > 0 ? (
                      pastAppointments.map((appointment) => (
                        <AppointmentCard
                          key={appointment.id}
                          appointment={appointment}
                          customerId={customer.id}
                          expertTimezone={timezone}
                        />
                      ))
                    ) : (
                      <div className="rounded-lg border border-dashed p-6 text-center">
                        <p className="text-muted-foreground">
                          No past appointments with this customer.
                        </p>
                      </div>
                    )}
                  </div>
                </TabsContent>
              </Tabs>
            ) : (
              <div className="rounded-lg border border-dashed p-6 text-center">
                <p className="mb-2 text-muted-foreground">
                  This customer hasn&apos;t booked any appointments yet.
                </p>
                <Button asChild variant="outline">
                  <Link href="/booking/events/new">Create an event to share</Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function CustomerDetailsPage() {
  return (
    <Suspense fallback={<div className="container py-10">Loading customer details...</div>}>
      <CustomerDetailsContent />
    </Suspense>
  );
}
