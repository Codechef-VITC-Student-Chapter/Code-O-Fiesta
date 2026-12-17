// Creates (or removes) throwaway participant accounts for the k6 load test in
// loadtest/k6-participants.js. Each team has two members, so `create 50` makes
// 100 users. All of them share one password, given in LOADTEST_PASSWORD.
//
// Accounts use the reserved .invalid domain, so no email can ever reach anyone,
// and teams are coded LOADTEST-001, LOADTEST-002, ... so cleanup removes
// exactly what this script made, plus everything the test generated for them.
//
//   LOADTEST_PASSWORD=... node --import tsx scripts/loadtest-users.ts create 50
//   node --import tsx scripts/loadtest-users.ts cleanup
import argon2 from 'argon2';
import mongoose from 'mongoose';
import { loadEnvConfig } from '@next/env';

loadEnvConfig(process.cwd());

import connectDB from '../src/lib/db';
import IntegrityLog from '../src/models/IntegrityLog';
import ParticipantIntegrity from '../src/models/ParticipantIntegrity';
import RateLimit from '../src/models/RateLimit';
import Score from '../src/models/Score';
import Submission from '../src/models/Submission';
import Team from '../src/models/Team';
import TeamRound from '../src/models/TeamRound';
import User from '../src/models/User';
import { TeamMember, TeamStatus, UserRole } from '../src/constants/event';

const EMAIL_DOMAIN = 'loadtest.invalid';
const TEAM_CODE_PREFIX = 'LOADTEST-';
const MAX_TEAMS = 500;

const pad = (n: number) => String(n).padStart(3, '0');

// Must match loadtest/k6-participants.js.
const loadTestEmail =(team: number, member: 1 | 2) =>
  `lt-${pad(team)}-${member}@${EMAIL_DOMAIN}`;

async function create(teamCount: number) {
  const password = process.env.LOADTEST_PASSWORD ?? '';
  if (password.length < 12) {
    throw new Error('Set LOADTEST_PASSWORD to a password of at least 12 characters.');
  }

  const passwordHash = await argon2.hash(password);
  let created = 0;

  for (let n = 1; n <= teamCount; n += 1) {
    const teamCode = `${TEAM_CODE_PREFIX}${pad(n)}`;
    if (await Team.exists({ teamCode })) continue;

    const team = await Team.create({
      teamCode,
      name: `Load Test ${pad(n)}`,
      members: [],
      captainId: null,
      status: TeamStatus.ACTIVE,
    });

    const members = await User.insertMany(
      ([1, 2] as const).map((member) => ({
        name: `Load Test ${pad(n)} Member ${member}`,
        email: loadTestEmail(n, member),
        passwordHash,
        role: UserRole.PARTICIPANT,
        teamId: team._id,
        teamMember: member === 1 ? TeamMember.MEMBER_1 : TeamMember.MEMBER_2,
        isActive: true,
      })),
    );

    team.set('members', members.map((user) => user._id));
    team.set('captainId', members[0]._id);
    await team.save();
    created += 1;
  }

  const total = await Team.countDocuments({ teamCode: new RegExp(`^${TEAM_CODE_PREFIX}`) });
  console.log(`Created ${created} team(s). Load-test teams now: ${total} (${total * 2} users).`);
  console.log(`Logins: ${loadTestEmail(1, 1)} ... ${loadTestEmail(total, 2)}`);
}

async function cleanup() {
  const teams = await Team.find({ teamCode: new RegExp(`^${TEAM_CODE_PREFIX}`) }).select('_id');
  const teamIds = teams.map((team) => team._id);
  const users = await User.find({ email: new RegExp(`@${EMAIL_DOMAIN.replace('.', '\\.')}$`) }).select('_id email');
  const userIds = users.map((user) => user._id);
  const userIdStrings = userIds.map(String);

  const results = await Promise.all([
    Submission.deleteMany({ teamId: { $in: teamIds } }),
    Score.deleteMany({ teamId: { $in: teamIds } }),
    TeamRound.deleteMany({ teamId: { $in: teamIds } }),
    ParticipantIntegrity.deleteMany({ userId: { $in: userIds } }),
    IntegrityLog.deleteMany({ userId: { $in: userIds } }),
    RateLimit.deleteMany({ _id: { $in: users.map((user) => `login:email:${user.email}`) } }),
    mongoose.connection.collection('run_rate_limits').deleteMany({ _id: { $in: userIdStrings as never[] } }),
  ]);
  const [submissions, scores, teamRounds] = results;

  const removedUsers = await User.deleteMany({ _id: { $in: userIds } });
  const removedTeams = await Team.deleteMany({ _id: { $in: teamIds } });

  console.log(
    `Removed ${removedTeams.deletedCount} team(s), ${removedUsers.deletedCount} user(s), ` +
      `${submissions.deletedCount} submission(s), ${scores.deletedCount} score(s), ` +
      `${teamRounds.deletedCount} team round(s), and their integrity and rate-limit records.`,
  );
}

async function main() {
  const [command, countArg] = process.argv.slice(2);
  await connectDB();

  if (command === 'create') {
    const teamCount = Number(countArg ?? 50);
    if (!Number.isInteger(teamCount) || teamCount < 1 || teamCount > MAX_TEAMS) {
      throw new Error(`Team count must be a whole number from 1 to ${MAX_TEAMS}.`);
    }
    await create(teamCount);
  } else if (command === 'cleanup') {
    await cleanup();
  } else {
    throw new Error('Usage: loadtest-users.ts create <teams> | cleanup');
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
