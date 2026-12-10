import { z } from 'zod';

import {
  ALL_LANGUAGES,
  QUESTION_FILE_FORMAT,
  QUESTION_LIMITS,
  QUESTION_TOPICS,
  REFERENCE_LANGUAGES,
} from '@/config/question-import';

/** A correct solution, kept with the problem for admins only. */
export const referenceSolutionSchema = z.object({
  language: z.enum(REFERENCE_LANGUAGES),
  code: z.string().min(1, 'Reference solution code is empty').max(50000),
});

/**
 * Reads a reference solution from an admin request: a valid one is returned,
 * blank code means "none" (null), and anything else is an error message.
 */
export function readReferenceSolution(value: unknown): { ok: true; value: z.infer<typeof referenceSolutionSchema> | null } | { ok: false; error: string } {
  if (value == null) return { ok: true, value: null };
  const code = (value as { code?: unknown }).code;
  if (typeof code === 'string' && code.trim() === '') return { ok: true, value: null };
  const parsed = referenceSolutionSchema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid reference solution' };
}

const text = (label: string, max: number) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

// Test data keeps its exact text; only Windows line endings are normalized.
const testText = (label: string) =>
  z
    .string({ error: `${label} is required` })
    .max(QUESTION_LIMITS.maxTestBytes, `${label} is too large (max ${QUESTION_LIMITS.maxTestBytes / 1024} KB)`)
    .transform((value) => value.replace(/\r\n/g, '\n'));

const exampleSchema = z.object({
  input: testText('Example input'),
  output: testText('Example output').refine((v) => v.trim().length > 0, 'Example output is empty'),
  explanation: text('Example explanation', 2000),
});

const testCaseSchema = z.object({
  input: testText('Test input'),
  expectedOutput: testText('Expected output').refine((v) => v.trim().length > 0, 'Expected output is empty'),
  // Admin-only justification for the case.
  reason: z.string().trim().max(1000, 'Test reason must be at most 1000 characters').optional(),
});

export const importedProblemSchema = z.object({
  title: text('Title', 80),
  description: text('Description', 20000),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD'], { error: 'difficulty must be EASY, MEDIUM or HARD' }),
  roundNumber: z.union([z.literal(1), z.literal(2), z.literal(3)], { error: 'roundNumber must be 1, 2 or 3' }),
  topic: z.enum(Object.keys(QUESTION_TOPICS) as [keyof typeof QUESTION_TOPICS], {
    error: `topic must be one of ${Object.keys(QUESTION_TOPICS).join(', ')}`,
  }),
  constraints: text('Constraints', 4000),
  inputFormat: text('Input format', 4000),
  outputFormat: text('Output format', 4000),
  examples: z
    .array(exampleSchema)
    .min(QUESTION_LIMITS.minExamples, `Add at least ${QUESTION_LIMITS.minExamples} example`)
    .max(QUESTION_LIMITS.maxExamples, `At most ${QUESTION_LIMITS.maxExamples} examples`),
  visibleTestCases: z
    .array(testCaseSchema)
    .min(QUESTION_LIMITS.minVisibleTests, `Add at least ${QUESTION_LIMITS.minVisibleTests} visible test case`)
    .max(QUESTION_LIMITS.maxVisibleTests, `At most ${QUESTION_LIMITS.maxVisibleTests} visible test cases`),
  hiddenTestCases: z
    .array(testCaseSchema)
    .min(QUESTION_LIMITS.minHiddenTests, `Add at least ${QUESTION_LIMITS.minHiddenTests} hidden test cases`)
    .max(QUESTION_LIMITS.maxHiddenTests, `At most ${QUESTION_LIMITS.maxHiddenTests} hidden test cases`),
  allowedLanguages: z
    .array(z.enum(ALL_LANGUAGES))
    .min(1)
    .optional()
    .transform((value) => (value ? [...new Set(value)] : [...ALL_LANGUAGES])),
  round3Constraints: z
    .object({
      recursionRequired: z.boolean().optional().default(false),
      noLoops: z.boolean().optional().default(false),
      maxLines: z.number().int().min(1).max(500).nullable().optional().default(null),
    })
    .optional(),
  cpuTimeLimit: z.number().min(0.5).max(10).optional().default(2),
  memoryLimit: z.number().int().min(16000).max(512000).optional().default(128000),
  // Checks the expected outputs, then is stored with the problem (admins only).
  referenceSolution: referenceSolutionSchema.optional(),
});

export type ImportedProblem = z.infer<typeof importedProblemSchema>;

const fileSchema = z.object({
  format: z.literal(QUESTION_FILE_FORMAT, {
    error: `"format" must be "${QUESTION_FILE_FORMAT}"`,
  }).optional(),
  problems: z
    .array(z.unknown(), { error: 'The file needs a "problems" array' })
    .min(1, 'The "problems" array is empty')
    .max(QUESTION_LIMITS.maxProblemsPerFile, `At most ${QUESTION_LIMITS.maxProblemsPerFile} problems per file`),
});

/**
 * Reads pasted text from an AI model. Tolerates what models commonly add
 * around the JSON: Markdown code fences and a sentence before or after.
 */
export function parseQuestionText(raw: string): unknown {
  if (raw.length > QUESTION_LIMITS.maxFileBytes) {
    throw new Error(`The JSON is too large (max ${QUESTION_LIMITS.maxFileBytes / 1024 / 1024} MB). Split it into smaller files.`);
  }

  let textValue = raw.trim().replace(/^﻿/, '');
  const fenced = textValue.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) textValue = fenced[1].trim();

  const start = textValue.search(/[[{]/);
  const end = Math.max(textValue.lastIndexOf('}'), textValue.lastIndexOf(']'));
  if (start === -1 || end < start) {
    throw new Error('No JSON found. Paste the JSON object the AI produced.');
  }

  try {
    return JSON.parse(textValue.slice(start, end + 1));
  } catch (error) {
    throw new Error(`The JSON is not valid: ${(error as Error).message}`);
  }
}

export type ProblemIssue = { index: number; title: string; errors: string[] };

/** Validates the whole file; each problem is checked on its own. */
export function validateQuestionFile(data: unknown): {
  valid: { index: number; problem: ImportedProblem }[];
  invalid: ProblemIssue[];
} {
  // A bare array of problems is accepted too.
  const wrapped = Array.isArray(data) ? { problems: data } : data;
  const file = fileSchema.safeParse(wrapped);
  if (!file.success) {
    throw new Error(file.error.issues[0]?.message ?? 'The file is not in the expected format.');
  }

  const valid: { index: number; problem: ImportedProblem }[] = [];
  const invalid: ProblemIssue[] = [];

  file.data.problems.forEach((entry, index) => {
    const parsed = importedProblemSchema.safeParse(entry);
    if (parsed.success) {
      valid.push({ index, problem: parsed.data });
      return;
    }
    const title =
      entry && typeof entry === 'object' && typeof (entry as { title?: unknown }).title === 'string'
        ? (entry as { title: string }).title
        : `Problem ${index + 1}`;
    invalid.push({
      index,
      title,
      errors: parsed.error.issues.slice(0, 6).map((issue) => {
        const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
        return `${where}${issue.message}`;
      }),
    });
  });

  return { valid, invalid };
}
