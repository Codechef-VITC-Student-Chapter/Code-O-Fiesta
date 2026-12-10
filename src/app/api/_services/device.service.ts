import crypto from 'crypto';
import { userAgent, type NextResponse } from 'next/server';
import type { Types } from 'mongoose';

import connectDB from '@/lib/db';
import DeviceEvent, { type DeviceEventType } from '@/models/DeviceEvent';
import GlobalSettings from '@/models/GlobalSettings';
import Team from '@/models/Team';
import User from '@/models/User';
import { UserRole } from '@/constants/event';

import { NotFoundError } from '../_lib/errors';
import { getClientIp } from '../_lib/rate-limit';

export type DeviceSettings = {
  singleDeviceLogin: boolean;
  blockMobileRounds: boolean;
};

/**
 * The two device toggles. Both default to on, also before the settings
 * document has them. Read from the database each time, because they gate
 * logins and round access and an admin turning one off must apply at once.
 */
export async function getDeviceSettings(): Promise<DeviceSettings> {
  await connectDB();
  const settings = await GlobalSettings.findOne()
    .select('singleDeviceLogin blockMobileRounds')
    .lean();
  return {
    singleDeviceLogin: settings?.singleDeviceLogin ?? true,
    blockMobileRounds: settings?.blockMobileRounds ?? true,
  };
}

// ── Which browser is this ────────────────────────────────────────────────────

const DEVICE_COOKIE = 'device_id';
const DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export type DeviceInfo = {
  // Random id kept in an httpOnly cookie, one per browser.
  id: string;
  // Human-readable, e.g. "Chrome on Windows".
  label: string;
  ip: string;
  // True when the browser had no id yet and the response must set one.
  isNew: boolean;
};

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || null;
  }
  return null;
}

function describeDevice(headers: Headers): string {
  const { browser, os, device } = userAgent({ headers });
  const label = [browser.name, os.name].filter(Boolean).join(' on ') || 'Unknown browser';
  return device.type ? `${label} (${device.type})` : label;
}

export function getDeviceInfo(request: Request): DeviceInfo {
  const existing = readCookie(request, DEVICE_COOKIE);
  const valid = existing && /^[0-9a-f-]{36}$/i.test(existing);
  return {
    id: valid ? existing : crypto.randomUUID(),
    label: describeDevice(request.headers),
    ip: getClientIp(request),
    isNew: !valid,
  };
}

export function setDeviceCookie(response: NextResponse, device: DeviceInfo) {
  if (!device.isNew) return;
  response.cookies.set({
    name: DEVICE_COOKIE,
    value: device.id,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DEVICE_COOKIE_MAX_AGE,
  });
}

// ── Admin feed ───────────────────────────────────────────────────────────────

type RecordInput = {
  type: DeviceEventType;
  user: { _id: Types.ObjectId | string; name?: string | null; teamId?: Types.ObjectId | string | null };
  fromDevice?: string;
  toDevice?: string;
  ip?: string;
  replacedActiveSession?: boolean;
};

/**
 * Adds an event to the admin's device feed. Never throws: a failed log must
 * not stop a participant from signing in.
 */
export async function recordDeviceEvent(input: RecordInput): Promise<void> {
  try {
    await connectDB();
    const teamId = input.user.teamId ?? null;
    const team = teamId ? await Team.findById(teamId).select('name').lean() : null;

    await DeviceEvent.create({
      type: input.type,
      userId: input.user._id,
      teamId,
      userName: input.user.name ?? '',
      teamName: team?.name ?? '',
      fromDevice: input.fromDevice ?? '',
      toDevice: input.toDevice ?? '',
      ip: input.ip ?? '',
      replacedActiveSession: input.replacedActiveSession ?? false,
    });
  } catch (error) {
    console.error('[device-events] failed to record event', error);
  }
}

/**
 * Frees one participant account so it can sign in on another device. Works
 * for accounts without a team too. Returns false when it wasn't signed in.
 */
export async function releaseUserSession(userId: string): Promise<boolean> {
  await connectDB();

  const user = await User.findOne({ _id: userId, role: { $ne: UserRole.ADMIN } })
    .select('name teamId sessionId lastDevice')
    .lean();
  if (!user) throw new NotFoundError('Participant not found');
  if (!user.sessionId) return false;

  await User.updateOne(
    { _id: user._id },
    { $set: { sessionId: null, sessionExpiresAt: null } },
  );
  await recordDeviceEvent({ type: 'ADMIN_SIGNED_OUT', user, fromDevice: user.lastDevice?.label ?? undefined });
  return true;
}

export async function listDeviceEvents(limit = 50) {
  await connectDB();
  const events = await DeviceEvent.find().sort({ createdAt: -1 }).limit(limit).lean();
  return events.map((event) => ({
    id: String(event._id),
    type: event.type,
    userId: String(event.userId),
    userName: event.userName,
    teamName: event.teamName,
    fromDevice: event.fromDevice,
    toDevice: event.toDevice,
    ip: event.ip,
    replacedActiveSession: event.replacedActiveSession,
    createdAt: event.createdAt,
  }));
}
