import { getLoginUrl } from '@/app/api/_lib/app-url';
import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError } from '@/app/api/_lib/errors';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import {
  importRegistrationBatch,
  type BulkImportResult,
} from '@/app/api/_services/registration.service';
import { validateRegistrationInput } from '@/app/api/_validators/registration';
import { BULK_BATCH_SIZE } from '@/config/registration';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await requireAdmin(request);

    const body = await request.json().catch(() => null);
    const teams = (body as { teams?: unknown } | null)?.teams;

    if (!Array.isArray(teams) || teams.length === 0 || teams.length > BULK_BATCH_SIZE) {
      throw new BadRequestError(`Send between 1 and ${BULK_BATCH_SIZE} teams at a time.`);
    }

    const accepted: Parameters<typeof importRegistrationBatch>[0] = [];
    const rejected: BulkImportResult[] = [];

    for (const raw of teams as Array<Record<string, unknown>>) {
      const row = Number(raw?.row);
      if (!Number.isInteger(row) || row < 1) throw new BadRequestError('Invalid row number');

      try {
        accepted.push({ row, input: validateRegistrationInput(raw) });
      } catch (error) {
        if (!(error instanceof BadRequestError)) throw error;
        rejected.push({ row, ok: false, message: error.message });
      }
    }

    const results = await importRegistrationBatch(accepted, getLoginUrl(request));

    return successResponse({
      results: [...results, ...rejected].sort((a, b) => a.row - b.row),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
