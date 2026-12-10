import { Types } from 'mongoose';

import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError } from '@/app/api/_lib/errors';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { releaseUserSession } from '@/app/api/_services/device.service';

// Signs one participant out of their current device, so a login refused as
// "already signed in on another device" can go through.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    await requireAdmin(request);

    const { userId } = await params;
    if (!Types.ObjectId.isValid(userId)) throw new BadRequestError('Invalid user id');

    const signedOut = await releaseUserSession(userId);
    return successResponse({ signedOut });
  } catch (error) {
    return errorResponse(error);
  }
}
