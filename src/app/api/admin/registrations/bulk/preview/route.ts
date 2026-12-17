import { getLoginUrl } from '@/app/api/_lib/app-url';
import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError } from '@/app/api/_lib/errors';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { previewBulkRegistration } from '@/app/api/_services/registration.service';
import { MAX_CSV_BYTES } from '@/config/registration';

export const dynamic = 'force-dynamic';

const TOO_LARGE = 'This file is larger than 1 MB. Split it into smaller files.';

export async function POST(request: Request) {
  try {
    await requireAdmin(request);

    // JSON escaping can roughly double the size of the CSV text.
    if (Number(request.headers.get('content-length') ?? 0) > MAX_CSV_BYTES * 2 + 1024) {
      throw new BadRequestError(TOO_LARGE);
    }

    const body = await request.json().catch(() => null);
    const csv = (body as { csv?: unknown } | null)?.csv;

    if (typeof csv !== 'string' || !csv.trim()) {
      throw new BadRequestError('Choose a CSV file first.');
    }
    if (Buffer.byteLength(csv, 'utf8') > MAX_CSV_BYTES) {
      throw new BadRequestError(TOO_LARGE);
    }

    const preview = await previewBulkRegistration(csv);
    return successResponse({ ...preview, loginUrl: getLoginUrl(request) });
  } catch (error) {
    return errorResponse(error);
  }
}
