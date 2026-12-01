'use client';

import * as React from 'react';
import { SetupCompletePublishCard } from '@/components/features/expert-setup/SetupCompletePublishCard';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { checkExpertSetupStatus } from '@/server/actions/expert-setup';
import { useUser } from '@clerk/nextjs';
import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import ReactConfetti from 'react-confetti';

// Generate unique IDs for skeleton items
const skeletonIds = [
  'profile-skeleton',
  'settings-skeleton',
  'business-skeleton',
  'identity-skeleton',
  'security-skeleton',
  'product-skeleton',
  'discount-skeleton',
  'bank-skeleton',
];

// Step type definition
type SetupStep = {
  id: string;
  name: string;
  description: string;
  href: string;
  completed: boolean;
  position: number;
};

export default function ExpertSetupPage() {
  const { isLoaded, user } = useUser();
  const [showConfetti, setShowConfetti] = useState(false);
  const [isProfilePublished, setIsProfilePublished] = useState(false);
  // Bumped on every publish toggle so an in-flight status refresh that started
  // before the toggle can't overwrite the newer value.
  const publishVersionRef = useRef(0);
  const confettiShownRef = useRef(false);

  // Button text mapping by step ID
  const buttonTextMap: Record<string, string> = {
    google_account: 'Configure',
    discount: 'Add Discount',
    payment: 'Setup Payments',
    // Default for other steps is 'Complete'
  };

  const [steps, setSteps] = useState<SetupStep[]>([
    {
      id: 'profile',
      name: 'Fill out your expert profile',
      description: 'Complete your profile with your expertise, bio, and profile picture',
      href: '/booking/expert',
      completed: false,
      position: 1,
    },
    {
      id: 'availability',
      name: 'Set your availability',
      description: "Define when you're available for consultations",
      href: '/booking/schedule',
      completed: false,
      position: 2,
    },
    {
      id: 'events',
      name: 'Create a service',
      description: 'Create at least one service to offer to clients',
      href: '/booking/events',
      completed: false,
      position: 3,
    },
    {
      id: 'google_account',
      name: 'Connect Google account',
      description: 'Connect your Google account for calendar integration',
      href: '/account/security',
      completed: false,
      position: 4,
    },
    {
      id: 'identity',
      name: 'Verify your identity',
      description: 'Complete identity verification for your account',
      href: '/account/identity',
      completed: false,
      position: 5,
    },
    {
      id: 'payment',
      name: 'Connect payment account',
      description: 'Set up Stripe Connect to receive payments',
      href: '/account/billing',
      completed: false,
      position: 6,
    },
  ]);

  // Load setup status on component mount and when user changes
  useEffect(() => {
    const loadSetupStatus = async () => {
      if (!isLoaded || !user) return;

      try {
        const result = await checkExpertSetupStatus();
        if (result.success && result.setupStatus) {
          // Update completed steps
          setSteps((prev) =>
            prev.map((step) => ({
              ...step,
              completed: !!result.setupStatus?.[step.id as keyof typeof result.setupStatus],
            })),
          );

          // Celebrate once per visit, not every time the confetti ends.
          if (result.isSetupComplete && !confettiShownRef.current) {
            confettiShownRef.current = true;
            setShowConfetti(true);
          }

          // Update the profile published status (now reading from database)
          if (result.isPublished !== undefined) {
            setIsProfilePublished(Boolean(result.isPublished));
          }
        }
      } catch (error) {
        console.error('Failed to load setup status:', error);
      }
    };

    loadSetupStatus();
  }, [isLoaded, user]);

  useEffect(() => {
    if (!showConfetti) return;
    const timer = setTimeout(() => setShowConfetti(false), 8000);
    return () => clearTimeout(timer);
  }, [showConfetti]);

  // Refresh status when the page gains focus (user comes back from another tab)
  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (!document.hidden && isLoaded && user) {
        try {
          const versionAtStart = publishVersionRef.current;
          const result = await checkExpertSetupStatus();
          if (publishVersionRef.current !== versionAtStart) return;
          if (result.success && result.isPublished !== undefined) {
            setIsProfilePublished(Boolean(result.isPublished));
          }
        } catch (error) {
          console.error('Failed to refresh setup status:', error);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [isLoaded, user]);

  // Check if all steps are completed
  const allStepsCompleted = steps.every((step) => step.completed);

  // Render button with appropriate link and handling for each step
  const renderStepButton = (step: SetupStep) => {
    if (step.completed) {
      return <CheckCircle2 className="h-8 w-8 text-green-500" />;
    }

    // Special handling for payment step - ensure identity is verified first
    if (step.id === 'payment') {
      const identityStep = steps.find((s) => s.id === 'identity');
      if (identityStep && !identityStep.completed) {
        return (
          <Button asChild>
            <Link href="/account/identity?redirectTo=billing">Complete Identity First</Link>
          </Button>
        );
      }
    }

    // Get button text from mapping, fallback to 'Complete' if not found
    const buttonText = buttonTextMap[step.id] || 'Complete';

    return (
      <Button asChild>
        <Link href={step.href}>{buttonText}</Link>
      </Button>
    );
  };

  if (!isLoaded) {
    return <SetupSkeleton />;
  }

  return (
    <div className="container py-10">
      {showConfetti && (
        <ReactConfetti
          recycle={false}
          numberOfPieces={500}
          wind={0.01}
          gravity={0.3}
          initialVelocityY={20}
          tweenDuration={100}
        />
      )}
      <div className="mx-auto max-w-3xl">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold">Welcome to Eleva Care!</h1>
          <p className="mt-2 text-muted-foreground">
            Complete these steps to set up your expert profile and start helping others
          </p>
        </div>

        {allStepsCompleted ? (
          <SetupCompletePublishCard
            isPublished={isProfilePublished}
            onPublishStatusChange={(newStatus) => {
              publishVersionRef.current += 1;
              setIsProfilePublished(newStatus);
            }}
          />
        ) : null}

        <div className="space-y-6">
          {steps.map((step) => (
            <div key={step.id} className="flex items-start gap-6">
              <div className="relative flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-muted text-xl">
                {step.position}
                {step.completed && (
                  <div className="absolute -right-1 -top-1 rounded-full bg-white p-0.5">
                    <CheckCircle2 className="h-5 w-5 text-green-500" />
                  </div>
                )}
              </div>

              <div className="flex flex-1 items-center justify-between">
                <div className="space-y-1">
                  <h3 className="text-lg font-medium">{step.name}</h3>
                  <p className="text-sm text-muted-foreground">{step.description}</p>
                </div>

                {renderStepButton(step)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SetupSkeleton() {
  return (
    <div className="container py-10">
      <div className="mx-auto max-w-3xl">
        <div className="mb-8 text-center">
          <Skeleton className="mx-auto h-10 w-64" />
          <Skeleton className="mx-auto mt-2 h-5 w-80" />
        </div>

        <div className="space-y-6">
          {skeletonIds.map((id) => (
            <div key={id} className="flex items-start gap-6">
              <Skeleton className="h-10 w-10 rounded-full" />
              <div className="flex flex-1 items-center justify-between">
                <div className="w-3/4 space-y-1">
                  <Skeleton className="h-6 w-48" />
                  <Skeleton className="h-4 w-64" />
                </div>
                <Skeleton className="h-9 w-24 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
