import argon2 from 'argon2';
import crypto from 'crypto';

import { UserRole } from '@/constants/event';
import connectDB from '@/lib/db';
import User from '@/models/User';

import { ConflictError, UnauthorizedError } from '../_lib/errors';

import type { AdminLoginInput, LoginInput } from '../_validators/auth';

export async function loginUser({
  email,
  password,
  teamMember,
}: LoginInput) {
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