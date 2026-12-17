import connectDB from '@/lib/db';
import Problem from '@/models/Problem';

import {
  parseQuestionText,
  validateQuestionFile,
  type ImportedProblem,
} from '../_validators/question-import';

import { compareOutputs, executeTestCases } from './judge.service';

/*
 * Bulk question import. Flow:
 *   1. preview: parse and validate the pasted JSON, flag duplicate titles;
 *   2. verify (optional, per problem): run the reference solution through
 *      Judge0 on every example and test case and compare with the expected
 *      outputs the AI wrote;
 *   3. import: create the problems (inactive unless asked otherwise).
 */

export type PreviewRow = {
  index: number;
  title: string;
  status: 'ready' | 'duplicate' | 'invalid';
  errors: string[];
  problem?: ImportedProblem;
  summary?: {
    roundNumber: number;
    topic: string;
    difficulty: string;
    examples: number;
    visibleTests: number;
    hiddenTests: number;
    hasReference: boolean;
  };
};

function titleKey(title: string) {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

async function existingTitleKeys(problems: ImportedProblem[]) {
  await connectDB();
  const existing = await Problem.find({
    roundNumber: { $in: [...new Set(problems.map((p) => p.roundNumber))] },
  })
    .select('title roundNumber')
    .lean();
  return new Set(existing.map((p) => `${p.roundNumber}:${titleKey(p.title)}`));
}

/** Accepts pasted text (possibly wrapped in Markdown) or an already-parsed object. */
export async function previewQuestionImport(input: string | unknown): Promise<PreviewRow[]> {
  const data = typeof input === 'string' ? parseQuestionText(input) : input;
  const { valid, invalid } = validateQuestionFile(data);

  const taken = await existingTitleKeys(valid.map((v) => v.problem));
  const seen = new Map<string, number>();

  const rows: PreviewRow[] = invalid.map((issue) => ({
    index: issue.index,
    title: issue.title,
    status: 'invalid',
    errors: issue.errors,
  }));

  for (const { index, problem } of valid) {
    const key = `${problem.roundNumber}:${titleKey(problem.title)}`;
    const summary = {
      roundNumber: problem.roundNumber,
      topic: problem.topic,
      difficulty: problem.difficulty,
      examples: problem.examples.length,
      visibleTests: problem.visibleTestCases.length,
      hiddenTests: problem.hiddenTestCases.length,
      hasReference: Boolean(problem.referenceSolution),
    };

    if (taken.has(key)) {
      rows.push({ index, title: problem.title, status: 'duplicate', errors: ['A problem with this title already exists in this round'], summary });
    } else if (seen.has(key)) {
      rows.push({ index, title: problem.title, status: 'invalid', errors: [`Same title as problem ${seen.get(key)! + 1} in this file`], summary });
    } else {
      seen.set(key, index);
      rows.push({ index, title: problem.title, status: 'ready', errors: [], problem, summary });
    }
  }

  return rows.sort((a, b) => a.index - b.index);
}

export type VerifyCase = {
  kind: 'example' | 'visible' | 'hidden';
  number: number;
  input: string;
  expected: string;
  actual: string;
  ok: boolean;
  verdict: string;
  error?: string;
};

export type VerifyResult = {
  status: 'passed' | 'mismatch' | 'error' | 'skipped';
  message: string;
  cases: VerifyCase[];
};

/**
 * Runs the reference solution on every example and test case and compares
 * its output with the expected output in the file.
 */
export async function verifyProblem(problem: ImportedProblem): Promise<VerifyResult> {
  if (!problem.referenceSolution) {
    return { status: 'skipped', message: 'No reference solution in the file, so the expected outputs were not checked.', cases: [] };
  }
  if (!process.env.JUDGE0_API_URL) {
    return { status: 'skipped', message: 'Judge0 is not configured (JUDGE0_API_URL), so the expected outputs were not checked.', cases: [] };
  }

  const all = [
    ...problem.examples.map((e, i) => ({ kind: 'example' as const, number: i + 1, input: e.input, expected: e.output })),
    ...problem.visibleTestCases.map((t, i) => ({ kind: 'visible' as const, number: i + 1, input: t.input, expected: t.expectedOutput })),
    ...problem.hiddenTestCases.map((t, i) => ({ kind: 'hidden' as const, number: i + 1, input: t.input, expected: t.expectedOutput })),
  ];

  let results;
  try {
    results = await executeTestCases({
      sourceCode: problem.referenceSolution.code,
      language: problem.referenceSolution.language,
      testCases: all.map((c) => ({ input: c.input, expectedOutput: c.expected })),
      // Generous limits: this checks correctness, not speed.
      cpuTimeLimit: Math.max(problem.cpuTimeLimit, 5),
      memoryLimit: Math.max(problem.memoryLimit, 256000),
      mode: 'examples',
    });
  } catch (error) {
    return { status: 'error', message: `Judge0 could not run the reference solution: ${(error as Error).message}`, cases: [] };
  }

  const cases: VerifyCase[] = all.map((c, i) => {
    const result = results[i];
    const actual = result?.actualOutput ?? '';
    const ran = result && !['COMPILATION_ERROR', 'RUNTIME_ERROR', 'TIME_LIMIT_EXCEEDED', 'MEMORY_LIMIT_EXCEEDED', 'PENDING'].includes(result.verdict);
    return {
      ...c,
      actual,
      ok: Boolean(ran) && compareOutputs(actual, c.expected),
      verdict: result?.verdict ?? 'PENDING',
      ...(ran ? {} : { error: (result?.compileOutput || result?.stderr || result?.verdict || 'No result').slice(0, 500) }),
    };
  });

  const crashed = cases.filter((c) => c.error);
  const wrong = cases.filter((c) => !c.ok && !c.error);

  if (crashed.length > 0) {
    return {
      status: 'error',
      message: `The reference solution failed on ${crashed.length} case${crashed.length === 1 ? '' : 's'} (${crashed[0].verdict}). Fix the solution or the input.`,
      cases,
    };
  }
  if (wrong.length > 0) {
    return {
      status: 'mismatch',
      message: `${wrong.length} of ${cases.length} expected outputs differ from what the reference solution prints.`,
      cases,
    };
  }
  return { status: 'passed', message: `All ${cases.length} cases match the reference solution.`, cases };
}

/** Replaces every expected output with the reference solution's output. */
export function applyReferenceOutputs(problem: ImportedProblem, verify: VerifyResult): ImportedProblem {
  const pick = (kind: VerifyCase['kind'], n: number, fallback: string) =>
    verify.cases.find((c) => c.kind === kind && c.number === n)?.actual.replace(/\s+$/, '') ?? fallback;

  return {
    ...problem,
    examples: problem.examples.map((e, i) => ({ ...e, output: pick('example', i + 1, e.output) })),
    visibleTestCases: problem.visibleTestCases.map((t, i) => ({ ...t, expectedOutput: pick('visible', i + 1, t.expectedOutput) })),
    hiddenTestCases: problem.hiddenTestCases.map((t, i) => ({ ...t, expectedOutput: pick('hidden', i + 1, t.expectedOutput) })),
  };
}

export type ImportOutcome = { index: number; title: string; ok: boolean; id?: string; message?: string };

/** Creates the problems. Duplicate titles are skipped, never overwritten. */
export async function importProblems(
  problems: { index: number; problem: ImportedProblem }[],
  { activate }: { activate: boolean },
): Promise<ImportOutcome[]> {
  const taken = await existingTitleKeys(problems.map((p) => p.problem));
  const outcomes: ImportOutcome[] = [];

  for (const { index, problem } of problems) {
    const key = `${problem.roundNumber}:${titleKey(problem.title)}`;
    if (taken.has(key)) {
      outcomes.push({ index, title: problem.title, ok: false, message: 'Skipped: a problem with this title already exists in this round' });
      continue;
    }

    try {
      const created = await Problem.create({
        title: problem.title,
        description: problem.description,
        difficulty: problem.difficulty,
        roundNumber: problem.roundNumber,
        topic: problem.topic,
        constraints: problem.constraints,
        inputFormat: problem.inputFormat,
        outputFormat: problem.outputFormat,
        examples: problem.examples,
        visibleTestCases: problem.visibleTestCases,
        hiddenTestCases: problem.hiddenTestCases,
        allowedLanguages: problem.allowedLanguages,
        round3Constraints: problem.round3Constraints ?? { recursionRequired: false, noLoops: false, maxLines: null },
        cpuTimeLimit: problem.cpuTimeLimit,
        memoryLimit: problem.memoryLimit,
        referenceSolution: problem.referenceSolution,
        isActive: activate,
      });
      taken.add(key);
      outcomes.push({ index, title: problem.title, ok: true, id: String(created._id) });
    } catch (error) {
      outcomes.push({ index, title: problem.title, ok: false, message: (error as Error).message.slice(0, 300) });
    }
  }

  return outcomes;
}
