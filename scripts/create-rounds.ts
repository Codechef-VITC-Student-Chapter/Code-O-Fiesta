// Creates any of Rounds 1-3 that don't exist yet, so they appear in the admin
// Stage Control Panel. It never changes a round that already exists and never
// touches users, teams or problems (unlike the seed scripts, which also create
// test accounts). Safe to run more than once.
//
//   Local:   npm run rounds:create
//   Docker:  docker compose exec app node --import tsx scripts/create-rounds.ts
import mongoose from 'mongoose';
import { loadEnvConfig } from '@next/env';

loadEnvConfig(process.cwd());

import connectDB from '../src/lib/db';
import Problem from '../src/models/Problem';
import Round from '../src/models/Round';
import { ROUND_1_CONFIG, ROUND_2_CONFIG, ROUND_3_CONFIG } from '../src/config/rounds';
import { Round1Path, Round1Topic, RoundStatus } from '../src/constants/event';

const ROUND_1_PATHS = [
  { shape: Round1Path.TRIANGLE, topic: Round1Topic.BASIC_MATH_NUMBERS },
  { shape: Round1Path.CIRCLE, topic: Round1Topic.STRING_MANIPULATION },
  { shape: Round1Path.SQUARE, topic: Round1Topic.ARRAYS_LOGIC },
  { shape: Round1Path.STAR, topic: Round1Topic.LOOPS_PATTERNS },
];

async function activeProblemCount(roundNumber: number, topic?: Round1Topic) {
  return Problem.countDocuments({ roundNumber, isActive: true, ...(topic ? { topic } : {}) });
}

async function main() {
  await connectDB();

  const round3Problems = await activeProblemCount(3);

  const definitions = [
    {
      roundNumber: 1,
      name: 'Round 1',
      durationSeconds: ROUND_1_CONFIG.durationMinutes * 60,
      configuration: {
        problemCount: ROUND_1_CONFIG.problemCount,
        round1: { paths: ROUND_1_PATHS },
      },
    },
    {
      roundNumber: 2,
      name: 'Round 2',
      durationSeconds: ROUND_2_CONFIG.durationMinutes * 60,
      configuration: {
        problemCount: ROUND_2_CONFIG.problemCount,
        round2: {
          questionCount: ROUND_2_CONFIG.problemCount,
          member1DurationSeconds: ROUND_2_CONFIG.member1DurationMinutes * 60,
          member2DurationSeconds: ROUND_2_CONFIG.member2DurationMinutes * 60,
        },
      },
    },
    {
      roundNumber: 3,
      name: 'Round 3',
      durationSeconds: ROUND_3_CONFIG.durationMinutes * 60,
      configuration: {
        problemCount: round3Problems || 3,
        round3: {
          basePoints: ROUND_3_CONFIG.scoring.baseSolve,
          ouroborosPoints: ROUND_3_CONFIG.scoring.ouroboros,
          shortAndSweetPoints: ROUND_3_CONFIG.scoring.shortAndSweet,
          oneShotWonderPoints: ROUND_3_CONFIG.scoring.oneShotWonder,
        },
      },
    },
  ];

  for (const definition of definitions) {
    const existing = await Round.findOne({ roundNumber: definition.roundNumber });
    if (existing) {
      console.log(`Round ${definition.roundNumber}: already exists (${existing.status}), left unchanged.`);
    } else {
      await Round.create({ ...definition, status: RoundStatus.UPCOMING });
      console.log(`Round ${definition.roundNumber}: created (UPCOMING, ${definition.durationSeconds / 60} min).`);
    }
  }

  console.log('\nActive problems in the database:');
  for (const { shape, topic } of ROUND_1_PATHS) {
    const count = await activeProblemCount(1, topic);
    console.log(`  Round 1, ${shape} path (${topic}): ${count}${count === 0 ? '  <- no problems for this path' : ''}`);
  }
  for (const roundNumber of [2, 3]) {
    const count = await activeProblemCount(roundNumber);
    console.log(`  Round ${roundNumber}: ${count}${count === 0 ? '  <- no problems yet' : ''}`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
