'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import Link from 'next/link';
import {
  DEVICE_EVENT_LABEL,
  describeDeviceEvent,
  deviceEventWho,
  formatEventTime,
  useDeviceEvents,
} from '@/lib/deviceEvents';
import SignOutParticipantButton from './SignOutParticipantButton';

// Newest event this browser has dismissed, kept per browser so each organizer
// clears their own alerts.
const SEEN_KEY = 'cof_admin_device_events_seen';
const MAX_SHOWN = 3;

const listeners = new Set<() => void>();

function readSeen(): string | null {
  try {
    return window.localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function writeSeen(iso: string) {
  try {
    window.localStorage.setItem(SEEN_KEY, iso);
  } catch {
    // Private mode: alerts just come back on the next page load.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

// '' on the server: nothing is shown until the browser knows what was seen.
const getServerSnapshot = () => '';

/**
 * Pops up on every admin page when a participant switches devices, is refused
 * on a second device, or is signed out by an organizer.
 */
export default function DeviceEventAlerts() {
  const { events } = useDeviceEvents();
  const seen = useSyncExternalStore(subscribe, readSeen, getServerSnapshot);
  const newest = events[0]?.createdAt;

  // First visit from this browser: start from now instead of replaying the
  // whole history. The Integrity page still lists it.
  useEffect(() => {
    if (seen === null && newest) writeSeen(newest);
  }, [seen, newest]);

  if (!seen) return null;

  const unseen = events.filter((event) => event.createdAt > seen);
  if (unseen.length === 0) return null;

  const dismiss = () => writeSeen(unseen[0].createdAt);

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 left-4 sm:left-auto z-50 sm:w-[26rem] hd-card shadow-hd-lg overflow-hidden hd-pop"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b-2 border-ink bg-warn-soft">
        <span className="hd-label text-ink">
          Device activity · {unseen.length} new
        </span>
        <button type="button" onClick={dismiss} className="hd-btn hd-btn-ghost hd-btn-sm">
          Dismiss
        </button>
      </div>

      <ul className="divide-y-2 divide-[var(--border-subtle)]">
        {unseen.slice(0, MAX_SHOWN).map((event) => (
          <li key={event.id} className="px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-bold text-sm text-ink">{DEVICE_EVENT_LABEL[event.type]}</span>
              <span className="font-mono text-[0.6875rem] text-muted shrink-0">
                {formatEventTime(event.createdAt)}
              </span>
            </div>
            <p className="text-sm text-ink mt-0.5">{deviceEventWho(event)}</p>
            <p className="text-xs text-charcoal mt-0.5">{describeDeviceEvent(event)}</p>
            {event.type === 'LOGIN_BLOCKED' && (
              <div className="mt-2">
                <SignOutParticipantButton userId={event.userId} who={deviceEventWho(event)} />
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t-2 border-ink bg-paper">
        <span className="text-xs text-muted">
          {unseen.length > MAX_SHOWN ? `and ${unseen.length - MAX_SHOWN} more` : ''}
        </span>
        <Link
          href="/admin/integrity#device-activity"
          onClick={dismiss}
          className="font-bold text-sm underline underline-offset-4"
        >
          View all
        </Link>
      </div>
    </div>
  );
}
