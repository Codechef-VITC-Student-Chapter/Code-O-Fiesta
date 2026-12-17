import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError } from '@/app/api/_lib/errors';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { previewQuestionImport } from '@/app/api/_services/question-import.service';

export const dynamic = 'force-dynamic';

// Checks pasted JSON without writing anything.
export async function POST(request: Request) {
  try {
    await requireAdmin(request);
    const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
    if (typeof body?.text !== 'string' || !body.text.trim()) {
      throw new BadRequestError('Paste the JSON first.');
    }

    try {
      return successResponse({ rows: await previewQuestionImport(body.text) });
    } catch (error) {
      // Parse and format problems are the admin's to fix, not server errors.
      if (error instanceof Error && !('status' in error)) throw new BadRequestError(error.message);
      throw error;
    }
  } catch (error) {
    return errorResponse(error);
  }
}
