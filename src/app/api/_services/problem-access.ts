import { Types } from 'mongoose';

import connectDB from '@/lib/db';
import TeamRound from '@/models/TeamRound';

const ASSIGNMENT_PATH: Record<number, string> = {
  1: 'round1.problems.problemId',
  2: 'round2.questions.problemId',
  3: 'round3.problems.problemId',
};

export const NOT_ASSIGNED_MESSAGE = 'This problem is not assigned to your team.';

/**
 * True when the problem is on the team's own list for that round. Running or
 * submitting any other problem would let a team try hidden tests, or the
 * reference solution, of problems it was never given.
 */
export async function isProblemAssignedToTeam(
  teamId: string,
  roundNumber: number,
  problemId: string,
): Promise<boolean> {
  const path = ASSIGNMENT_PATH[roundNumber];
  if (!path || !Types.ObjectId.isValid(teamId) || !Types.ObjectId.isValid(problemId)) {
    return false;
  }

  await connectDB();
  const assigned = await TeamRound.exists({
    teamId: new Types.ObjectId(teamId),
    [path]: new Types.ObjectId(problemId),
  });
  return Boolean(assigned);
}
