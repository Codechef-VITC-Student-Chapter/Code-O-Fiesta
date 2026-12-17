// Shared by server and client, so it must stay free of secrets and Node APIs.

export const ASSISTANT_LEVELS = ['off', 'syntax', 'nudge'] as const;
export type AssistantLevel = (typeof ASSISTANT_LEVELS)[number];

export const ASSISTANT_ROUNDS = [1, 2, 3] as const;
export type AssistantRound = (typeof ASSISTANT_ROUNDS)[number];

// Thinking tokens count against the reply budget, so each approved model runs
// at its lowest supported level. Custom model IDs send no thinking setting
// because Gemini returns an error when a model doesn't support the field.
export const APPROVED_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (recommended)', thinkingLevel: 'MINIMAL' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', thinkingLevel: 'MINIMAL' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', thinkingLevel: 'MINIMAL' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', thinkingLevel: 'LOW' },
] as const;

export const DEFAULT_ASSISTANT_MODEL = 'gemini-3.5-flash-lite';

export const MODEL_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,79}$/;

export const ASSISTANT_LIMITS = {
  maxMessageChars: 1500,
  maxCodeBytes: 8 * 1024,
  maxErrorChars: 2000,
  maxReplyChars: 2400,
  maxOutputTokens: 2048,
  rateWindowSeconds: 30,
  minRateMessages: 3,
  maxRateMessages: 5,
  defaultRateMessages: 3,
  defaultSnippetLines: 5,
  minSnippetLines: 1,
  maxSnippetLines: 10,
} as const;

export interface AssistantRoundSettings {
  level: AssistantLevel;
  maxMessages: number | null;
  model: string;
}

export interface AssistantSettings {
  enabled: boolean;
  model: string;
  fallbackModel: string;
  rateLimitMessages: number;
  maxSnippetLines: number;
  testedModels: string[];
  perRound: Record<AssistantRound, AssistantRoundSettings>;
}

export function defaultAssistantSettings(): AssistantSettings {
  const round = (): AssistantRoundSettings => ({ level: 'off', maxMessages: null, model: '' });
  return {
    enabled: false,
    model: DEFAULT_ASSISTANT_MODEL,
    fallbackModel: '',
    rateLimitMessages: ASSISTANT_LIMITS.defaultRateMessages,
    maxSnippetLines: ASSISTANT_LIMITS.defaultSnippetLines,
    testedModels: [],
    perRound: { 1: round(), 2: round(), 3: round() },
  };
}
