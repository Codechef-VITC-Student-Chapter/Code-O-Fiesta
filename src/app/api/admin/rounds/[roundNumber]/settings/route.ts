import { NextRequest } from 'next/server';
import { z } from 'zod';

import connectDB from '@/lib/db';
import Round from '@/models/Round';
import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError, NotFoundError } from '@/app/api/_lib/errors';
import { errorResponse, successResponse } from '@/app/api/_lib/response';

const settingsSchema = z.object({
  checkCustomInput: z.boolean(),
});

/** Admin-only: per-round participant settings. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ roundNumber: string }> }) {
  try {
    await requireAdmin(req);
    const roundNumber = Number((await params).roundNumber);
    if (![1, 2, 3].includes(roundNumber)) throw new BadRequestError('Invalid round number');

    const parsed = settingsSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new BadRequestError(parsed.error.issues[0]?.message ?? 'Invalid settings');

    await connectDB();
    const round = await Round.findOneAndUpdate(
      { roundNumber },
      { $set: { 'configuration.checkCustomInput': parsed.data.checkCustomInput } },
      { new: true },
    ).lean();
    if (!round) throw new NotFoundError(`Round ${roundNumber} does not exist`);

    return successResponse({
      roundNumber,
      checkCustomInput: Boolean(round.configuration?.checkCustomInput),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
