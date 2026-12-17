import { Types } from 'mongoose';
import { z } from 'zod';

import {
  ASSISTANT_LEVELS,
  ASSISTANT_LIMITS,
  MODEL_ID_PATTERN,
} from '@/config/assistant';

const objectId = z
  .string()
  .refine((value) => Types.ObjectId.isValid(value), 'Invalid ID');

const roundNumber = z.union([z.literal(1), z.literal(2), z.literal(3)]);

// Loose on purpose: the live Gemini call is the real validation.
export const saveAiKeySchema = z
  .object({
    apiKey: z
      .string()
      .trim()
      .min(20, 'That does not look like a Gemini API key.')
      .max(200, 'That does not look like a Gemini API key.')
      .regex(/^[\x21-\x7e]+$/, 'That does not look like a Gemini API key.'),
  })
  .strict();

// .strict() is what rejects a `model` field added from DevTools.
export const chatRequestSchema = z
  .object({
    problemId: objectId,
    roundNumber,
    message: z
      .string()
      .trim()
      .min(1, 'Type a question first.')
      .max(
        ASSISTANT_LIMITS.maxMessageChars,
        `Keep your question under ${ASSISTANT_LIMITS.maxMessageChars} characters.`,
      ),
    includeCode: z.boolean().default(false),
    // Accepted up to a hard ceiling, then trimmed to the 8 KB prompt cap.
    code: z.string().max(200_000).optional(),
    lastError: z.string().max(50_000).optional(),
  })
  .strict();

export type ChatRequest = z.infer<typeof chatRequestSchema>;

const modelId = z
  .string()
  .trim()
  .regex(MODEL_ID_PATTERN, 'Enter a valid model ID.');

const optionalModelId = z.union([z.literal(''), modelId]);

const roundSettingsPatch = z
  .object({
    level: z.enum(ASSISTANT_LEVELS).optional(),
    maxMessages: z.number().int().min(1).max(10_000).nullable().optional(),
    model: optionalModelId.optional(),
  })
  .strict();

export const assistantSettingsPatchSchema = z
  .object({
    assistant: z
      .object({
        enabled: z.boolean().optional(),
        model: modelId.optional(),
        fallbackModel: optionalModelId.optional(),
        rateLimitMessages: z
          .number()
          .int()
          .min(ASSISTANT_LIMITS.minRateMessages)
          .max(ASSISTANT_LIMITS.maxRateMessages)
          .optional(),
        maxSnippetLines: z
          .number()
          .int()
          .min(ASSISTANT_LIMITS.minSnippetLines)
          .max(ASSISTANT_LIMITS.maxSnippetLines)
          .optional(),
        perRound: z
          .object({
            1: roundSettingsPatch.optional(),
            2: roundSettingsPatch.optional(),
            3: roundSettingsPatch.optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict();

export type AssistantSettingsPatch = z.infer<
  typeof assistantSettingsPatchSchema
>['assistant'];

export const testModelSchema = z.object({ model: modelId }).strict();

export const clearLogsSchema = z
  .object({
    confirm: z.literal('CLEAR'),
    roundNumber: roundNumber.optional(),
  })
  .strict();

const queryFlag = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => value === 'true');

export const adminLogQuerySchema = z.object({
  round: z.coerce.number().int().min(1).max(3).optional(),
  teamId: objectId.optional(),
  userId: objectId.optional(),
  problemId: objectId.optional(),
  blockedOnly: queryFlag,
  format: z.enum(['json', 'csv']).default('json'),
  limit: z.coerce.number().int().min(1).max(1000).default(300),
});

export type AdminLogQuery = z.infer<typeof adminLogQuerySchema>;
