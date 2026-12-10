import { Types } from 'mongoose';

import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError } from '@/app/api/_lib/errors';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { releaseTeamSessions } from '@/app/api/_services/registration.service';

// Signs the team's members out of their current devices so they can sign in
// on another one. Participants can only be signed in on one device at a time.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ teamId: string }> },
) {
  try {
    await requireAdmin(request);

    const { teamId } = await params;
    if (!Types.ObjectId.isValid(teamId)) throw new BadRequestError('Invalid team id');

    const signedOut = await releaseTeamSessions(teamId);

    return successResponse({ signedOut });
  } catch (error) {
    return errorResponse(error);
  }
}
