import { z } from 'zod';

import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError } from '@/app/api/_lib/errors';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { compareOutputs, executeTestCases } from '@/app/api/_services/judge.service';
import { REFERENCE_LANGUAGES } from '@/config/question-import';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const RUN_STATES = ['COMPILATION_ERROR', 'RUNTIME_ERROR', 'TIME_LIMIT_EXCEEDED', 'MEMORY_LIMIT_EXCEEDED', 'PENDING'];

const bodySchema = z.object({
  language: z.enum(REFERENCE_LANGUAGES),
  code: z.string().min(1, 'The solution code is empty').max(50000),
  cases: z
    .array(z.object({ input: z.string().max(200000), expectedOutput: z.string().max(200000) }))
    .min(1, 'No test cases to run')
    .max(100, 'At most 100 test cases per run'),
  cpuTimeLimit: z.number().positive().max(10).optional(),
  memoryLimit: z.number().int().positive().max(512000).optional(),
});

type RunTestResult = {
  ok: boolean;
  verdict: string;
  actual: string;
  error?: string;
  timeMs?: number;
};

/**
 * Admin-only: runs a solution on the test cases in the problem editor (one or
 * all of them) and reports, per case, what it printed and whether that matches
 * the expected output. Nothing is saved.
 */
export async function POST(request: Request) {
  try {
    await requireAdmin(request);
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.issues[0]?.message ?? 'Invalid request');
    }
    if (!process.env.JUDGE0_API_URL) {
      throw new BadRequestError('Judge0 is not configured (JUDGE0_API_URL), so tests cannot be run.');
    }

    const { language, code, cases, cpuTimeLimit, memoryLimit } = parsed.data;
    const results = await executeTestCases({
      sourceCode: code,
      language,
      testCases: cases,
      cpuTimeLimit: cpuTimeLimit ?? 2,
      memoryLimit: memoryLimit ?? 128000,
      mode: 'examples',
    });

    const out: RunTestResult[] = cases.map((c, i) => {
      const r = results[i];
      const actual = r?.actualOutput ?? '';
      const verdict = r?.verdict ?? 'PENDING';
      const ran = !RUN_STATES.includes(verdict);
      return {
        ok: ran && compareOutputs(actual, c.expectedOutput),
        verdict,
        actual,
        timeMs: r?.executionTime,
        ...(ran ? {} : { error: (r?.compileOutput || r?.stderr || verdict).slice(0, 2000) }),
      };
    });

    return successResponse({ results: out });
  } catch (error) {
    return errorResponse(error);
  }
}
