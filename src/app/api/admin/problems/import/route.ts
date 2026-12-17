import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError } from '@/app/api/_lib/errors';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { importProblems } from '@/app/api/_services/question-import.service';
import { importedProblemSchema, type ImportedProblem } from '@/app/api/_validators/question-import';
import { QUESTION_LIMITS } from '@/config/question-import';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
    const body = (await request.json().catch(() => null)) as
      | { problems?: unknown; activate?: unknown }
      | null;

    if (!Array.isArray(body?.problems) || body.problems.length === 0) {
      throw new BadRequestError('No problems to import.');
    }
    if (body.problems.length > QUESTION_LIMITS.maxProblemsPerFile) {
      throw new BadRequestError(`At most ${QUESTION_LIMITS.maxProblemsPerFile} problems per import.`);
    }

    // Re-validated here: the server never trusts what the browser sends.
    const problems: { index: number; problem: ImportedProblem }[] = body.problems.map((entry, i) => {
      const { index, problem } = (entry ?? {}) as { index?: unknown; problem?: unknown };
      const parsed = importedProblemSchema.safeParse(problem);
      if (!parsed.success) {
        throw new BadRequestError(`Problem ${i + 1}: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
      }
      return { index: typeof index === 'number' ? index : i, problem: parsed.data };
    });

    const results = await importProblems(problems, { activate: body.activate === true });
    return successResponse({ results }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
