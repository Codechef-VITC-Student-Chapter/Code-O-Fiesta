import argon2 from 'argon2';
import crypto from 'crypto';

import { TeamMember, TeamStatus, UserRole } from '@/constants/event';
import connectDB from '@/lib/db';
import GlobalSettings from '@/models/GlobalSettings';
import IntegrityLog from '@/models/IntegrityLog';
import Team from '@/models/Team';
import User from '@/models/User';

import { ApiError, ConflictError, ForbiddenError, UnauthorizedError } from '../_lib/errors';
import { isMailConfigured } from '../_lib/mailer';
import { SESSION_MAX_AGE_SECONDS, type SessionPayload } from '../_lib/auth';
import type { SignupInput, TeamCredentialsInput } from '../_validators/auth';

import { sendVerificationEmail } from './email-verification.service';
import {
  claimRegistrationKeys,
  createTeamWithUniqueCode,
  emailClaimKey,
  isDuplicateKeyError,
  teamClaimKey,
} from './registration.service';

/*
 * Public, CTFd-style self-registration:
 *   1. sign up with name, email and password (an account with no team);
 *   2. confirm their email through the link we send (unless an admin has
 *      turned verification off);
 *   3. create a team (becoming Member 1) or join one with its name and team
 *      password (becoming Member 2).
 * Admin registration with emailed credentials keeps working alongside it. The
 * admin decides with one switch whether sign-up is open.
 */

export const TEAM_SIZE = 2;

export type SignupSettings = {
  signupsOpen: boolean;
  requireEmailVerification: boolean;
};

export async function getSignupSettings(): Promise<SignupSettings> {
  await connectDB();
  const settings = await GlobalSettings.findOne().select('registration').lean();
  return {
    signupsOpen: settings?.registration?.signupsOpen === true,
    // On unless an admin has turned it off.
    requireEmailVerification: settings?.registration?.requireEmailVerification !== false,
  };
}

const SETTING_LOG: Record<keyof SignupSettings, (on: boolean) => string> = {
  signupsOpen: (on) =>
    `PUBLIC_SIGNUPS_${on ? 'OPENED' : 'CLOSED'}: Admin toggled public sign-ups`,
  requireEmailVerification: (on) =>
    `SIGNUP_EMAIL_VERIFICATION_${on ? 'REQUIRED' : 'NOT_REQUIRED'}: Admin toggled email verification for sign-ups`,
};

export async function updateSignupSettings(
  session: SessionPayload,
  patch: Partial<SignupSettings>,
): Promise<SignupSettings> {
  await connectDB();

  const before = await getSignupSettings();
  const changes = (Object.keys(patch) as (keyof SignupSettings)[]).filter(
    (key) => typeof patch[key] === 'boolean' && patch[key] !== before[key],
  );

  if (changes.length > 0) {
    await GlobalSettings.updateOne(
      {},
      {
        $set: Object.fromEntries(
          changes.map((key) => [`registration.${key}`, patch[key]]),
        ),
      },
      { upsert: true },
    );

    await IntegrityLog.insertMany(
      changes.map((key) => ({
        userId: session.userId,
        type: 'ADMIN_ACTION',
        details: SETTING_LOG[key](patch[key] as boolean),
        severity: 'NONE',
      })),
    );
  }

  return getSignupSettings();
}

/** Accounts that signed up but have not created or joined a team yet. */
export async function countTeamlessParticipants(): Promise<number> {
  await connectDB();
  return User.countDocuments({ role: UserRole.PARTICIPANT, teamId: null });
}

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  teamId: string | null;
  teamMember: string | null;
  sessionId: string;
};

export type SignupResult = {
  user: SessionUser;
  verification: { required: boolean; emailSent: boolean; emailError?: string };
};

export async function signupUser(input: SignupInput, appUrl: string | null): Promise<SignupResult> {
  const { signupsOpen, requireEmailVerification } = await getSignupSettings();
  if (!signupsOpen) {
    throw new ForbiddenError(
      'Sign-ups are closed. Use the login credentials your organizers sent you.',
    ).withCode('SIGNUPS_CLOSED');
  }

  // Refuse up front rather than create accounts that can never be verified.
  if (requireEmailVerification && (!isMailConfigured() || !appUrl)) {
    throw new ApiError(
      503,
      'Sign-up needs email verification, but email is not set up on the server yet. Please ask an organizer.',
    ).withCode('MAIL_NOT_CONFIGURED');
  }

  const releaseClaim = await claimRegistrationKeys([emailClaimKey(input.email)]);
  let user;

  try {
    const existing = await User.findOne({ email: input.email })
      .select('role teamId emailVerified')
      .lean();

    if (existing) {
      // An account nobody ever verified doesn't hold the address: otherwise
      // anyone could block a member by signing up with their email first.
      const abandoned =
        existing.role === UserRole.PARTICIPANT &&
        !existing.teamId &&
        existing.emailVerified === false;

      if (!abandoned) {
        throw new ConflictError('An account with this email already exists. Log in instead.');
      }

      await User.deleteOne({ _id: existing._id, teamId: null, emailVerified: false });
    }

    user = await User.create({
      name: input.name,
      email: input.email,
      passwordHash: await argon2.hash(input.password),
      role: UserRole.PARTICIPANT,
      teamId: null,
      isActive: true,
      sessionId: crypto.randomUUID(),
      sessionExpiresAt: new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000),
      emailVerified: !requireEmailVerification,
    });
  } finally {
    await releaseClaim();
  }

  const delivery = requireEmailVerification && appUrl
    ? await sendVerificationEmail(user, appUrl)
    : { emailSent: false };

  return {
    user: {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      teamId: null,
      teamMember: null,
      sessionId: user.sessionId ?? '',
    },
    verification: { required: requireEmailVerification, ...delivery },
  };
}

async function loadTeamlessUser(session: SessionPayload) {
  await connectDB();

  const user = await User.findById(session.userId).select(
    'name email role teamId isActive sessionId emailVerified',
  );
  if (!user || !user.isActive || user.role !== UserRole.PARTICIPANT) {
    throw new UnauthorizedError();
  }
  if (user.teamId) {
    throw new ConflictError('You are already on a team.').withCode('ALREADY_ON_TEAM');
  }
  if (user.emailVerified === false && (await getSignupSettings()).requireEmailVerification) {
    throw new ForbiddenError(
      'Verify your email first. Click the link we sent you, then try again.',
    ).withCode('EMAIL_NOT_VERIFIED');
  }
  return user;
}

function toSessionUser(
  user: { _id: unknown; name: string; email: string; role: string; sessionId?: string | null },
  teamId: string,
  teamMember: TeamMember,
): SessionUser {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    teamId,
    teamMember,
    sessionId: user.sessionId ?? '',
  };
}

export async function createOwnTeam(
  session: SessionPayload,
  input: TeamCredentialsInput,
): Promise<{ user: SessionUser; team: { id: string; name: string; teamCode: string } }> {
  const user = await loadTeamlessUser(session);
  const releaseClaim = await claimRegistrationKeys([teamClaimKey(input.teamName)]);

  try {
    const takenName = await Team.findOne({ name: input.teamName })
      .collation({ locale: 'en', strength: 2 })
      .select('_id')
      .lean();

    if (takenName) {
      throw new ConflictError(
        `Team name "${input.teamName}" is already taken. To join that team, use "Join a team".`,
      );
    }

    const team = await createTeamWithUniqueCode(input.teamName, {
      source: 'SIGNUP',
      joinPasswordHash: await argon2.hash(input.teamPassword),
    });

    // Conditional on teamId: null so two tabs cannot put one user on two teams.
    const assigned = await User.updateOne(
      { _id: user._id, teamId: null },
      { $set: { teamId: team._id, teamMember: TeamMember.MEMBER_1 } },
    );

    if (assigned.modifiedCount !== 1) {
      await Team.deleteOne({ _id: team._id });
      throw new ConflictError('You are already on a team.').withCode('ALREADY_ON_TEAM');
    }

    team.members = [user._id];
    team.captainId = user._id;
    await team.save();

    return {
      user: toSessionUser(user, String(team._id), TeamMember.MEMBER_1),
      team: { id: String(team._id), name: team.name, teamCode: team.teamCode },
    };
  } finally {
    await releaseClaim();
  }
}

export async function joinTeam(
  session: SessionPayload,
  input: TeamCredentialsInput,
): Promise<{ user: SessionUser; team: { id: string; name: string; teamCode: string } }> {
  const user = await loadTeamlessUser(session);

  const team = await Team.findOne({ name: input.teamName, source: 'SIGNUP' })
    .collation({ locale: 'en', strength: 2 })
    .select('+joinPasswordHash name teamCode status members');

  // Same message for "no such team" and "wrong password", so team names can't
  // be probed. Admin-created teams have no join password and can't be joined.
  const invalid = new UnauthorizedError('Team name or team password is incorrect.').withCode(
    'BAD_TEAM_CREDENTIALS',
  );

  if (!team?.joinPasswordHash) throw invalid;
  if (!(await argon2.verify(team.joinPasswordHash, input.teamPassword))) throw invalid;

  if (team.status !== TeamStatus.ACTIVE) {
    throw new ConflictError('This team can no longer accept members.');
  }

  // Atomic seat reservation: only succeeds while the team has a free slot.
  const reserved = await Team.updateOne(
    { _id: team._id, [`members.${TEAM_SIZE - 1}`]: { $exists: false } },
    { $addToSet: { members: user._id } },
  );

  if (reserved.modifiedCount !== 1) {
    throw new ConflictError('This team is already full.').withCode('TEAM_FULL');
  }

  try {
    const assigned = await User.updateOne(
      { _id: user._id, teamId: null },
      { $set: { teamId: team._id, teamMember: TeamMember.MEMBER_2 } },
    );

    if (assigned.modifiedCount !== 1) {
      throw new ConflictError('You are already on a team.').withCode('ALREADY_ON_TEAM');
    }
  } catch (error) {
    await Team.updateOne({ _id: team._id }, { $pull: { members: user._id } });
    if (isDuplicateKeyError(error)) {
      throw new ConflictError('This team is already full.').withCode('TEAM_FULL');
    }
    throw error;
  }

  return {
    user: toSessionUser(user, String(team._id), TeamMember.MEMBER_2),
    team: { id: String(team._id), name: team.name, teamCode: team.teamCode },
  };
}
