// Removes the practice problems added by scripts/loadtest-problems.ts, plus
// every submission made to them. Run it before the contest.
//
//   node --import tsx scripts/loadtest-problems-cleanup.ts
//
// Only problems whose title starts with "[Load test] " are touched, so the
// contest's own problems are safe. Teams that were given one of these
// problems in a round (TeamRound) are listed, not changed: load-test teams are
// removed by scripts/loadtest-users.ts cleanup, and a real team's round can
// be reset from the admin panel.
import mongoose, { Types } from 'mongoose';
import { loadEnvConfig } from '@next/env';

loadEnvConfig(process.cwd());

import connectDB from '../src/lib/db';
import Problem from '../src/models/Problem';
import Submission from '../src/models/Submission';
import Team from '../src/models/Team';
import TeamRound from '../src/models/TeamRound';
import { TITLE_PREFIX } from '../loadtest/problems.js';

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function main() {
  await connectDB();

  const problems = await Problem.find({ title: { $regex: `^${escapeRegex(TITLE_PREFIX)}` } })
    .select('_id title')
    .lean();
  if (problems.length === 0) {
    console.log('No load-test problems found. Nothing to remove.');
    return;
  }
  const ids = problems.map((problem) => problem._id as Types.ObjectId);

  // Teams (other than load-test teams) whose round still points at one of
  // these problems.
  const teamRounds = await TeamRound.find({
    $or: [
      { 'round1.problems.problemId': { $in: ids } },
      { 'round2.questions.problemId': { $in: ids } },
      { 'round3.problems.problemId': { $in: ids } },
    ],
  })
    .select('teamId')
    .lean();
  const teams = await Team.find({
    _id: { $in: teamRounds.map((tr) => tr.teamId) },
    teamCode: { $not: /^LOADTEST-/ },
  })
    .select('teamCode name')
    .lean();

  const submissions = await Submission.deleteMany({ problemId: { $in: ids } });
  const removed = await Problem.deleteMany({ _id: { $in: ids } });

  console.log(`Removed ${removed.deletedCount} load-test problem(s) and ${submissions.deletedCount} submission(s) to them.`);
  if (teams.length) {
    console.log(`\n${teams.length} real team(s) had a load-test problem assigned in a round:`);
    for (const team of teams) console.log(`  ${team.teamCode}  ${team.name}`);
    console.log('Restart that round for them from the admin panel so they get real problems.');
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
