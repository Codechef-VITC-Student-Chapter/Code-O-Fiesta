import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError } from '@/app/api/_lib/errors';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { verifyProblem } from '@/app/api/_services/question-import.service';
import { importedProblemSchema } from '@/app/api/_validators/question-import';

export const dynamic = 'force-dynamic';
// One problem per request keeps each call well inside request timeouts.
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
    const body = (await request.json().catch(() => null)) as { problem?: unknown } | null;
    const parsed = importedProblemSchema.safeParse(body?.problem);
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message ?? 'Invalid problem');
    }

    return successResponse(await verifyProblem(parsed.data));
  } catch (error) {
    return errorResponse(error);
  }
}
