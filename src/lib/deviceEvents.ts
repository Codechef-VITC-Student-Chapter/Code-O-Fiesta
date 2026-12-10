'use client';

import useSWR from 'swr';

export type DeviceEventType = 'LOGIN_BLOCKED' | 'DEVICE_SWITCHED' | 'ADMIN_SIGNED_OUT';

export interface DeviceEvent {
  id: string;
  type: DeviceEventType;
  userId: string;
  userName: string;
  teamName: string;
  fromDevice: string;
  toDevice: string;
  ip: string;
  replacedActiveSession: boolean;
  createdAt: string;
}

const fetcher = async (url: string): Promise<{ events: DeviceEvent[] }> => {
  const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!res.ok) throw new Error(`Device events: ${res.status}`);
  return res.json();
};

/** Newest first. One shared request for every component that uses it. */
export function useDeviceEvents() {
  const { data, error } = useSWR('/api/admin/device-events', fetcher, {
    refreshInterval: 10000,
  });
  return { events: data?.events ?? [], loading: !data && !error, error };
}

/** Frees the participant's account so they can sign in on another device. */
export async function signOutParticipant(userId: string): Promise<{ signedOut: boolean }> {
  const res = await fetch(`/api/admin/users/${userId}/sign-out`, {
    method: 'POST',
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'Sign out failed');
  return data;
}

export const DEVICE_EVENT_LABEL: Record<DeviceEventType, string> = {
  LOGIN_BLOCKED: 'Second device blocked',
  DEVICE_SWITCHED: 'Device switched',
  ADMIN_SIGNED_OUT: 'Signed out by organizer',
};

export function deviceEventWho(event: DeviceEvent): string {
  const name = event.userName || 'A participant';
  return event.teamName ? `${name} (${event.teamName})` : name;
}

export function describeDeviceEvent(event: DeviceEvent): string {
  const from = event.fromDevice || 'another device';
  const to = event.toDevice || 'a new device';

  switch (event.type) {
    case 'LOGIN_BLOCKED':
      return `Tried to sign in on ${to} while still signed in on ${from}. The login was refused.`;
    case 'DEVICE_SWITCHED':
      return event.replacedActiveSession
        ? `Signed in on ${to}, which signed out ${from} while it was still in use.`
        : `Moved from ${from} to ${to}.`;
    case 'ADMIN_SIGNED_OUT':
      return `An organizer signed this account out of ${from}.`;
  }
}

export function formatEventTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
