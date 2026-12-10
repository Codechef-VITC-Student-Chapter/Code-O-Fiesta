'use client';

import React, { useSyncExternalStore } from 'react';
import Link from 'next/link';
import ParticipantLayout from '@/components/layout/ParticipantLayout';
import LoadingState from '@/components/common/LoadingState';
import { useGlobalSettings } from '@/hooks/useGlobalSettings';

const FINE_POINTER_QUERY = '(any-pointer: fine)';

/**
 * Phones and tablets. Besides the user agent, a device with no mouse or
 * trackpad at all counts as mobile: that also catches a phone in "desktop
 * site" mode and iPadOS, which reports itself as a Mac.
 */
function isMobileDevice(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile) return true;

  const ua = nav.userAgent;
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle|BlackBerry|Opera Mini|IEMobile/i.test(ua)) {
    return true;
  }
  if (/Macintosh/.test(ua) && nav.maxTouchPoints > 1) return true;

  return typeof window.matchMedia === 'function' && !window.matchMedia(FINE_POINTER_QUERY).matches;
}

function subscribe(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  // Re-check when a mouse is plugged in or removed.
  const query = window.matchMedia(FINE_POINTER_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

// null on the server: the device is unknown until the browser renders.
const getServerSnapshot = () => null;

export default function DesktopOnlyGate({ children }: { children: React.ReactNode }) {
  const mobile = useSyncExternalStore<boolean | null>(subscribe, isMobileDevice, getServerSnapshot);
  // Organizers can turn the block off from Integrity Monitoring.
  const { blockMobileRounds, isLoading } = useGlobalSettings();

  if (mobile === false) return <>{children}</>;

  if (mobile === null || isLoading) {
    return (
      <ParticipantLayout>
        <LoadingState message="Checking your device..." mode="full-page" />
      </ParticipantLayout>
    );
  }

  if (!blockMobileRounds) return <>{children}</>;

  return (
    <ParticipantLayout>
      <div className="flex flex-col items-center justify-center gap-6 text-center py-16 sm:py-20 px-4 min-h-[60vh]">
        <span className="hd-kicker text-ink">Computer required</span>
        <h1 className="hd-display text-[clamp(2.25rem,1.2rem+4.5vw,4.5rem)] text-ink max-w-3xl">
          Switch to a laptop
        </h1>
        <div className="p-4 rounded-[var(--radius)] border-2 border-ink shadow-hd bg-lilac text-ink">
          <svg className="w-9 h-9" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.5"
              d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
            />
          </svg>
        </div>
        <p className="text-sm text-charcoal max-w-md leading-relaxed">
          Rounds can only be attempted from a laptop or desktop computer. You can still check your
          team, results and profile from this device.
        </p>
        <Link href="/dashboard" className="hd-btn hd-btn-primary">
          Back to dashboard
        </Link>
      </div>
    </ParticipantLayout>
  );
}
