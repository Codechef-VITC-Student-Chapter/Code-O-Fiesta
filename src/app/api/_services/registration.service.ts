import argon2 from 'argon2';
import crypto from 'crypto';
import type { Types } from 'mongoose';

import { TeamMember, TeamStatus, UserRole } from '@/constants/event';
import connectDB from '@/lib/db';
import { MAX_CSV_TEAMS } from '@/config/registration';
import IntegrityLog from '@/models/IntegrityLog';
import ParticipantIntegrity from '@/models/ParticipantIntegrity';
import RateLimit from '@/models/RateLimit';
import Score from '@/models/Score';
import Submission from '@/models/Submission';
import Team from '@/models/Team';
import TeamRound from '@/models/TeamRound';
import User from '@/models/User';

import { parseCsv } from '../_lib/csv';
import { ApiError, BadRequestError, ConflictError, NotFoundError } from '../_lib/errors';
import { escapeHtml, isMailConfigured, sendMail } from '../_lib/mailer';
import { recordDeviceEvent } from './device.service';

import {
  mapCsvColumns,
  validateRegistrationInput,
  type RegistrationInput,
} from '../_validators/registration';

export type EmailStatus = 'SENT' | 'FAILED' | 'NOT_CONFIGURED';

export type RegisteredMember = {
  teamMember: TeamMember;
  name: string;
  email: string;
  emailStatus?: EmailStatus;
  emailError?: string;
};

export type RegisteredTeam = {
  id: string;
  teamCode: string;
  name: string;
  status: string;
  source: 'ADMIN' | 'SIGNUP';
  createdAt: string | null;
  members: RegisteredMember[];
};

const MEMBER_LABEL: Record<TeamMember, string> = {
  [TeamMember.MEMBER_1]: 'Member 1',
  [TeamMember.MEMBER_2]: 'Member 2',
};

// No look-alike characters (0/O, 1/l/I) — credentials get read off an email
// and typed by hand on event day.
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const TEAM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomString(alphabet: string, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[crypto.randomInt(alphabet.length)];
  }
  return out;
}

export function generatePassword(): string {
  for (;;) {
    const candidate = randomString(PASSWORD_ALPHABET, 12);
    if (/[A-Z]/.test(candidate) && /[a-z]/.test(candidate) && /[0-9]/.test(candidate)) {
      return candidate;
    }
  }
}

export function isDuplicateKeyError(error: unknown): boolean {
  return (error as { code?: number })?.code === 11000;
}

function credentialsEmail(args: {
  name: string;
  teamName: string;
  teamMember: TeamMember;
  email: string;
  password: string;
  loginUrl: string;
}) {
  const { name, teamName, teamMember, email, password, loginUrl } = args;
  const slot = MEMBER_LABEL[teamMember];

  const text = [
    `Hi ${name},`,
    '',
    `You are registered for Hackday as ${slot} of team "${teamName}".`,
    '',
    'Your login credentials:',
    `  Login page: ${loginUrl}`,
    `  Email:      ${email}`,
    `  Password:   ${password}`,
    `  Role:       ${slot}  (choose this on the login page)`,
    '',
    'Please keep these credentials private and do not share them. Your session',
    'is limited to one device at a time.',
    '',
    '— Hackday organizers',
  ].join('\n');

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f6f1e7;font-family:Arial,Helvetica,sans-serif;color:#15120d;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:2px solid #15120d;border-radius:12px;">
      <tr><td style="padding:24px 28px;">
        <h1 style="margin:0 0 12px;font-size:20px;">You're registered for Hackday</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Hi ${escapeHtml(name)}, you are <strong>${slot}</strong> of team <strong>${escapeHtml(teamName)}</strong>.</p>
        <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;background:#f6f1e7;border-radius:8px;font-size:14px;">
          <tr><td style="padding:10px 14px;color:#6b6558;width:90px;">Email</td><td style="padding:10px 14px;font-family:Consolas,monospace;">${escapeHtml(email)}</td></tr>
          <tr><td style="padding:10px 14px;color:#6b6558;">Password</td><td style="padding:10px 14px;font-family:Consolas,monospace;font-weight:bold;">${escapeHtml(password)}</td></tr>
          <tr><td style="padding:10px 14px;color:#6b6558;">Role</td><td style="padding:10px 14px;">${slot} <span style="color:#6b6558;">(choose this on the login page)</span></td></tr>
        </table>
        <p style="margin:20px 0;"><a href="${escapeHtml(loginUrl)}" style="display:inline-block;background:#15120d;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;font-size:14px;">Go to login</a></p>
        <p style="margin:0;font-size:12px;color:#6b6558;line-height:1.5;">Keep these credentials private. Your session is limited to one device at a time.</p>
      </td></tr>
    </table>
  </body>
</html>`;

  return {
    to: email,
    subject: `Your Hackday login credentials — ${teamName}`,
    text,
    html,
  };
}

async function deliverCredentials(args: {
  name: string;
  teamName: string;
  teamMember: TeamMember;
  email: string;
  password: string;
  loginUrl: string;
}): Promise<{ emailStatus: EmailStatus; emailError?: string }> {
  if (!isMailConfigured()) {
    return { emailStatus: 'NOT_CONFIGURED' };
  }

  try {
    await sendMail(credentialsEmail(args));
    return { emailStatus: 'SENT' };
  } catch (error) {
    console.error('Failed to send credentials email', {
      to: args.email,
      error: error instanceof Error ? error.message : error,
    });
    return {
      emailStatus: 'FAILED',
      emailError: error instanceof Error ? error.message.slice(0, 200) : 'Unknown error',
    };
  }
}

async function recordDelivery(
  userId: unknown,
  delivery: { emailStatus: EmailStatus; emailError?: string },
) {
  try {
    await User.updateOne(
      { _id: userId },
      {
        $set: {
          credentialsEmail: {
            status: delivery.emailStatus,
            at: new Date(),
            error: delivery.emailError ?? null,
          },
        },
      },
    );
  } catch (error) {
    // The email already went out, so a tracking failure must not fail the request.
    console.error('Failed to record credentials delivery', (error as Error).name);
  }
}

// Emails and team names have no unique index (existing data repeats them), so
// two admins importing the same file could otherwise create duplicate accounts.
const REGISTRATION_CLAIM_MS = 2 * 60 * 1000;

export function teamNameKey(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

export function teamClaimKey(teamName: string): string {
  return `registration:team:${teamNameKey(teamName)}`;
}

export function emailClaimKey(email: string): string {
  return `registration:email:${email}`;
}

function claimRegistration(input: RegistrationInput) {
  return claimRegistrationKeys([
    teamClaimKey(input.teamName),
    emailClaimKey(input.members.MEMBER_1.email),
    emailClaimKey(input.members.MEMBER_2.email),
  ]);
}

/**
 * Short-lived locks on team names and emails, shared by admin registration and
 * public sign-up so neither path can create a duplicate while the other runs.
 * Returns a function that releases the claim.
 */
export async function claimRegistrationKeys(keys: string[]) {
  const now = new Date();
  const claimed: string[] = [];

  await RateLimit.deleteMany({ _id: { $in: keys }, expiresAt: { $lte: now } });

  try {
    for (const key of keys) {
      await RateLimit.create({
        _id: key,
        count: 0,
        expiresAt: new Date(now.getTime() + REGISTRATION_CLAIM_MS),
      });
      claimed.push(key);
    }
  } catch (error) {
    await RateLimit.deleteMany({ _id: { $in: claimed } });
    if (isDuplicateKeyError(error)) {
      throw new ConflictError('This team is being registered right now');
    }
    throw error;
  }

  return () => RateLimit.deleteMany({ _id: { $in: keys } });
}

export async function createTeamWithUniqueCode(
  name: string,
  extra: { source?: 'ADMIN' | 'SIGNUP'; joinPasswordHash?: string } = {},
) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await Team.create({
        teamCode: `COF-${randomString(TEAM_CODE_ALPHABET, 5)}`,
        name,
        members: [],
        captainId: null,
        status: TeamStatus.ACTIVE,
        source: extra.source ?? 'ADMIN',
        ...(extra.joinPasswordHash ? { joinPasswordHash: extra.joinPasswordHash } : {}),
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
  }

  throw new Error('Could not allocate a unique team code');
}

export async function registerTeam(
  input: RegistrationInput,
  loginUrl: string,
): Promise<RegisteredTeam> {
  await connectDB();

  const emails = [input.members.MEMBER_1.email, input.members.MEMBER_2.email];
  const passwords: Record<TeamMember, string> = {
    [TeamMember.MEMBER_1]: generatePassword(),
    [TeamMember.MEMBER_2]: generatePassword(),
  };
  const created: { _id: Types.ObjectId; teamMember: TeamMember }[] = [];

  const releaseClaim = await claimRegistration(input);
  let team;

  try {
    const takenEmail = await User.findOne({ email: { $in: emails } })
      .select('email')
      .lean();

    if (takenEmail) {
      throw new ConflictError(`${takenEmail.email} is already registered`);
    }

    const takenName = await Team.findOne({ name: input.teamName })
      .collation({ locale: 'en', strength: 2 })
      .select('_id')
      .lean();

    if (takenName) {
      throw new ConflictError(`Team name "${input.teamName}" is already taken`);
    }

    team = await createTeamWithUniqueCode(input.teamName);

    try {
      for (const slot of [TeamMember.MEMBER_1, TeamMember.MEMBER_2]) {
        const member = input.members[slot];
        const user = await User.create({
          name: member.name,
          email: member.email,
          passwordHash: await argon2.hash(passwords[slot]),
          role: UserRole.PARTICIPANT,
          teamId: team._id,
          teamMember: slot,
          isActive: true,
        });
        created.push({ _id: user._id, teamMember: slot });
      }

      team.members = created.map((c) => c._id);
      team.captainId = created[0]._id;
      await team.save();
    } catch (error) {
      // Don't leave a half-registered team behind.
      await User.deleteMany({ teamId: team._id });
      await Team.deleteOne({ _id: team._id });
      throw error;
    }
  } finally {
    await releaseClaim();
  }

  const teamName = team.name;

  const results = await Promise.all(
    created.map(async ({ _id, teamMember: slot }) => {
      const member = input.members[slot];
      const delivery = await deliverCredentials({
        name: member.name,
        teamName,
        teamMember: slot,
        email: member.email,
        password: passwords[slot],
        loginUrl,
      });
      await recordDelivery(_id, delivery);
      return { teamMember: slot, name: member.name, email: member.email, ...delivery };
    }),
  );

  return {
    id: String(team._id),
    teamCode: team.teamCode,
    name: team.name,
    status: team.status ?? TeamStatus.ACTIVE,
    source: 'ADMIN',
    createdAt: team.get('createdAt')?.toISOString?.() ?? null,
    members: results,
  };
}

export async function listRegistrations(): Promise<RegisteredTeam[]> {
  await connectDB();

  const teams = await Team.find({}).sort({ createdAt: -1 }).limit(2000).lean();
  const users = await User.find({
    role: UserRole.PARTICIPANT,
    teamId: { $in: teams.map((t) => t._id) },
  })
    .select('name email teamMember teamId credentialsEmail')
    .lean();

  const byTeam = new Map<string, RegisteredMember[]>();
  for (const user of users) {
    const key = String(user.teamId);
    const list = byTeam.get(key) ?? [];
    list.push({
      teamMember: user.teamMember as TeamMember,
      name: user.name,
      email: user.email,
      ...(user.credentialsEmail
        ? {
            emailStatus: user.credentialsEmail.status as EmailStatus,
            ...(user.credentialsEmail.error ? { emailError: user.credentialsEmail.error } : {}),
          }
        : {}),
    });
    byTeam.set(key, list);
  }

  return teams.map((team) => ({
    id: String(team._id),
    teamCode: team.teamCode,
    name: team.name,
    status: team.status ?? TeamStatus.ACTIVE,
    source: team.source === 'SIGNUP' ? 'SIGNUP' : 'ADMIN',
    createdAt: (team as { createdAt?: Date }).createdAt?.toISOString() ?? null,
    members: (byTeam.get(String(team._id)) ?? []).sort((a, b) =>
      a.teamMember.localeCompare(b.teamMember),
    ),
  }));
}

/**
 * Signs every member of a team out of their current device, so they can sign
 * in on another one (for a dead laptop or cleared cookies). Returns how many
 * members had an active session.
 */
export async function releaseTeamSessions(teamId: string): Promise<number> {
  await connectDB();

  const team = await Team.exists({ _id: teamId });
  if (!team) throw new NotFoundError('Team not found');

  const signedIn = await User.find({ teamId, role: UserRole.PARTICIPANT, sessionId: { $ne: null } })
    .select('name teamId lastDevice')
    .lean();
  if (signedIn.length === 0) return 0;

  await User.updateMany(
    { _id: { $in: signedIn.map((u) => u._id) } },
    { $set: { sessionId: null, sessionExpiresAt: null } },
  );

  await Promise.all(
    signedIn.map((user) =>
      recordDeviceEvent({ type: 'ADMIN_SIGNED_OUT', user, fromDevice: user.lastDevice?.label }),
    ),
  );
  return signedIn.length;
}

/**
 * Issues a fresh password to one or both members of a team and emails it.
 * Passwords are stored hashed, so an existing one can never be re-sent — this
 * rotates it instead (and signs the member out of any active session).
 */
export async function resendCredentials(
  teamId: string,
  teamMember: TeamMember | null,
  loginUrl: string,
): Promise<RegisteredMember[]> {
  if (!isMailConfigured()) {
    throw new BadRequestError('Mail is not configured on the server (SMTP_* env vars missing)');
  }

  await connectDB();

  const team = await Team.findById(teamId).lean();
  if (!team) throw new NotFoundError('Team not found');

  const users = await User.find({
    teamId: team._id,
    role: UserRole.PARTICIPANT,
    ...(teamMember ? { teamMember } : {}),
  });

  if (users.length === 0) throw new NotFoundError('No matching team member found');

  return Promise.all(
    users.map(async (user) => {
      const password = generatePassword();
      user.passwordHash = await argon2.hash(password);
      user.sessionId = null;
      user.sessionExpiresAt = null;
      await user.save();

      const delivery = await deliverCredentials({
        name: user.name,
        teamName: team.name,
        teamMember: user.teamMember as TeamMember,
        email: user.email,
        password,
        loginUrl,
      });
      await recordDelivery(user._id, delivery);

      return {
        teamMember: user.teamMember as TeamMember,
        name: user.name,
        email: user.email,
        ...delivery,
      };
    }),
  );
}

export type BulkPreviewRow = {
  row: number;
  status: 'ready' | 'skipped' | 'invalid';
  message?: string;
  teamName: string;
  member1: { name: string; email: string };
  member2: { name: string; email: string };
};

export type BulkImportResult = {
  row: number;
  ok: boolean;
  message?: string;
  team?: RegisteredTeam;
};

/** Reads and checks a CSV without writing anything. */
export async function previewBulkRegistration(csv: string) {
  const records = parseCsv(csv);
  const headerIndex = records.findIndex((record) => record.some((cell) => cell.trim()));

  if (headerIndex === -1) throw new BadRequestError('This CSV file is empty.');

  const columns = mapCsvColumns(records[headerIndex]);
  const dataRows = records
    .map((cells, index) => ({ cells, row: index + 1 }))
    .slice(headerIndex + 1)
    .filter(({ cells }) => cells.some((cell) => cell.trim()));

  if (dataRows.length === 0) throw new BadRequestError('This CSV has no team rows.');
  if (dataRows.length > MAX_CSV_TEAMS) {
    throw new BadRequestError(
      `This CSV has ${dataRows.length} teams. The limit is ${MAX_CSV_TEAMS} per file, so split it into smaller files.`,
    );
  }

  const parsed = dataRows.map(({ cells, row }) => {
    const value = (index: number) => (cells[index] ?? '').trim();
    const base = {
      row,
      teamName: value(columns.teamName),
      member1: { name: value(columns.member1Name), email: value(columns.member1Email) },
      member2: { name: value(columns.member2Name), email: value(columns.member2Email) },
    };

    try {
      const input = validateRegistrationInput(base);
      return {
        ...base,
        teamName: input.teamName,
        member1: input.members.MEMBER_1,
        member2: input.members.MEMBER_2,
        input,
      };
    } catch (error) {
      if (!(error instanceof BadRequestError)) throw error;
      return { ...base, input: null, error: error.message };
    }
  });

  const valid = parsed.filter((row) => row.input);

  await connectDB();

  const [existingUsers, existingTeams] = await Promise.all([
    User.find({ email: { $in: valid.flatMap((row) => [row.member1.email, row.member2.email]) } })
      .select('email teamId')
      .lean(),
    Team.find({ name: { $in: valid.map((row) => row.teamName) } })
      .collation({ locale: 'en', strength: 2 })
      .select('name')
      .lean(),
  ]);

  const usersByEmail = new Map<string, string[]>();
  for (const user of existingUsers) {
    usersByEmail.set(user.email, [...(usersByEmail.get(user.email) ?? []), String(user.teamId)]);
  }
  const teamIdByName = new Map(
    existingTeams.map((team) => [teamNameKey(team.name), String(team._id)]),
  );

  const seenTeams = new Map<string, { row: number; signature: string }>();
  const seenEmails = new Map<string, number>();

  const rows: BulkPreviewRow[] = parsed.map((entry) => {
    const { row, teamName, member1, member2 } = entry;
    const result = (status: BulkPreviewRow['status'], message?: string): BulkPreviewRow => ({
      row,
      status,
      ...(message ? { message } : {}),
      teamName,
      member1: { name: member1.name, email: member1.email },
      member2: { name: member2.name, email: member2.email },
    });

    if (!entry.input) return result('invalid', entry.error);

    const nameKey = teamNameKey(teamName);
    const signature = [nameKey, member1.email, member2.email].join('|');
    const earlierTeam = seenTeams.get(nameKey);
    const existingTeamId = teamIdByName.get(nameKey);
    const member1Teams = usersByEmail.get(member1.email) ?? [];
    const member2Teams = usersByEmail.get(member2.email) ?? [];

    // Lets an interrupted import be finished by uploading the same file again.
    if (
      existingTeamId &&
      member1Teams.includes(existingTeamId) &&
      member2Teams.includes(existingTeamId)
    ) {
      return result('skipped', 'Already registered');
    }

    if (earlierTeam?.signature === signature) {
      return result('skipped', `Same team as row ${earlierTeam.row}`);
    }
    if (earlierTeam) {
      return result('invalid', `Team name is also used on row ${earlierTeam.row}`);
    }

    for (const email of [member1.email, member2.email]) {
      const earlierRow = seenEmails.get(email);
      if (earlierRow) return result('invalid', `${email} is also on row ${earlierRow}`);
    }

    seenTeams.set(nameKey, { row, signature });
    seenEmails.set(member1.email, row);
    seenEmails.set(member2.email, row);

    if (member1Teams.length > 0) return result('invalid', `${member1.email} is already registered`);
    if (member2Teams.length > 0) return result('invalid', `${member2.email} is already registered`);
    if (existingTeamId) return result('invalid', 'Team name is already taken');

    return result('ready');
  });

  const count = (status: BulkPreviewRow['status']) =>
    rows.filter((row) => row.status === status).length;

  return {
    rows,
    counts: { ready: count('ready'), skipped: count('skipped'), invalid: count('invalid') },
    mailConfigured: isMailConfigured(),
  };
}

export async function importRegistrationBatch(
  teams: Array<{ row: number; input: RegistrationInput }>,
  loginUrl: string,
): Promise<BulkImportResult[]> {
  const results: BulkImportResult[] = [];

  // One at a time, because each team hashes two passwords with argon2.
  for (const { row, input } of teams) {
    try {
      results.push({ row, ok: true, team: await registerTeam(input, loginUrl) });
    } catch (error) {
      if (!(error instanceof ApiError)) {
        console.error('Bulk registration failed for a row', (error as Error).name);
      }
      results.push({
        row,
        ok: false,
        message: error instanceof ApiError ? error.message : 'Could not register this team',
      });
    }
  }

  return results;
}

/** Removes a registration made by mistake — only while the team has no activity. */
export async function deleteRegistration(teamId: string): Promise<void> {
  await connectDB();

  const team = await Team.findById(teamId).select('_id').lean();
  if (!team) throw new NotFoundError('Team not found');

  const [rounds, submissions, scores] = await Promise.all([
    TeamRound.exists({ teamId: team._id }),
    Submission.exists({ teamId: team._id }),
    Score.exists({ teamId: team._id }),
  ]);

  if (rounds || submissions || scores) {
    throw new ConflictError('This team already has event activity and cannot be removed');
  }

  const userIds = (await User.find({ teamId: team._id }).select('_id').lean()).map((u) => u._id);

  await Promise.all([
    ParticipantIntegrity.deleteMany({ userId: { $in: userIds } }),
    IntegrityLog.deleteMany({ userId: { $in: userIds } }),
  ]);
  await User.deleteMany({ _id: { $in: userIds }, role: UserRole.PARTICIPANT });
  await Team.deleteOne({ _id: team._id });
}
