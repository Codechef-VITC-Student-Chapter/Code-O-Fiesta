import argon2 from 'argon2';
import crypto from 'crypto';

import { UserRole } from '@/constants/event';
import connectDB from '@/lib/db';
import User from '@/models/User';

import { SESSION_MAX_AGE_SECONDS } from '../_lib/auth';
import { ConflictError, UnauthorizedError } from '../_lib/errors';
import { type DeviceInfo, getDeviceSettings, recordDeviceEvent } from './device.service';

import type { AdminLoginInput, LoginInput } from '../_validators/auth';

export const SESSION_ACTIVE_MESSAGE =
  'This account is already signed in on another device. Log out on that device first, or ask an organizer to sign it out.';

/**
 * With single-device login on (the default), a participant account can be
 * signed in on one browser at a time. Signing in again on the same browser is
 * allowed: `currentSessionId` is the session already on it, and `device.id`
 * its long-lived browser id. With it off, the newest login wins and the old
 * device is signed out. Either way, a login from a different browser than
 * last time is reported to the admin feed.
 */
export async function loginUser(
  { email, password, teamMember }: LoginInput,
  currentSessionId: string | null,
  device: DeviceInfo,
) {
  await connectDB();

  // Self-registered accounts have a unique email (and may have no team slot
  // yet), so participants are found by email. Older test data reused one email
  // for both slots; the slot only needs picking when the password matches both.
  const candidates = await User.find({
    email,
    role: { $ne: UserRole.ADMIN },
    isActive: true,
    ...(teamMember ? { teamMember } : {}),
  }).limit(5);

  const matches = [];
  for (const candidate of candidates) {
    if (await argon2.verify(candidate.passwordHash, password)) {
      matches.push(candidate);
    }
  }

  if (matches.length === 0) {
    throw new UnauthorizedError(
      'Invalid email or password',
    );
  }

  if (matches.length > 1) {
    throw new ConflictError(
      'This email is used by both members of a team. Choose which member you are.',
    ).withCode('MEMBER_REQUIRED');
  }

  const user = matches[0];

  const { singleDeviceLogin } = await getDeviceSettings();

  // Claim the account in one atomic update so two devices signing in at the
  // same moment cannot both win. Returns the user as it was before.
  const now = new Date();
  const sessionId = crypto.randomUUID();
  const previous = await User.findOneAndUpdate(
    singleDeviceLogin
      ? {
          _id: user._id,
          $or: [
            { sessionId: null },
            // Sessions from before this field existed: no expiry known.
            { sessionExpiresAt: null },
            { sessionExpiresAt: { $lte: now } },
            { 'lastDevice.id': device.id },
            ...(currentSessionId ? [{ sessionId: currentSessionId }] : []),
          ],
        }
      : { _id: user._id },
    {
      $set: {
        sessionId,
        sessionExpiresAt: new Date(now.getTime() + SESSION_MAX_AGE_SECONDS * 1000),
        lastDevice: { id: device.id, label: device.label, ip: device.ip, at: now },
      },
    },
    { returnDocument: 'before' },
  ).lean();

  if (!previous) {
    await recordDeviceEvent({
      type: 'LOGIN_BLOCKED',
      user,
      fromDevice: user.lastDevice?.label,
      toDevice: device.label,
      ip: device.ip,
    });
    throw new ConflictError(SESSION_ACTIVE_MESSAGE).withCode('SESSION_ACTIVE');
  }

  if (previous.lastDevice?.id && previous.lastDevice.id !== device.id) {
    const oldSessionLive =
      Boolean(previous.sessionId) &&
      previous.sessionId !== currentSessionId &&
      (!previous.sessionExpiresAt || previous.sessionExpiresAt > now);

    await recordDeviceEvent({
      type: 'DEVICE_SWITCHED',
      user,
      fromDevice: previous.lastDevice.label,
      toDevice: device.label,
      ip: device.ip,
      // Only possible with single-device login off.
      replacedActiveSession: oldSessionLive,
    });
  }

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    teamId: user.teamId?.toString() ?? null,
    teamMember: user.teamMember ?? null,
    sessionId,
  };
}

export async function loginAdmin({
  email,
  password,
}: AdminLoginInput) {
  await connectDB();

  const user = await User.findOne({
    email,
    role: UserRole.ADMIN,
  });

  if (!user) {
    throw new UnauthorizedError(
      'Invalid email or password',
    );
  }

  if (!user.isActive) {
    throw new UnauthorizedError(
      'Invalid email or password',
    );
  }

  const passwordMatches = await argon2.verify(
    user.passwordHash,
    password,
  );

  if (!passwordMatches) {
    throw new UnauthorizedError(
      'Invalid email or password',
    );
  }

  const sessionId = crypto.randomUUID();
  user.sessionId = sessionId;
  await user.save();

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    teamId: user.teamId?.toString() ?? null,
    teamMember: user.teamMember ?? null,
    sessionId,
  };
}