import { Types } from 'mongoose';

import {
  ASSISTANT_LIMITS,
  ASSISTANT_ROUNDS,
  defaultAssistantSettings,
  type AssistantRound,
  type AssistantRoundSettings,
  type AssistantSettings,
} from '@/config/assistant';
import { ROUND_2_CONFIG } from '@/config/rounds';
import {
  RoundStatus,
  TeamMember,
  TeamRoundStatus,
  TeamStatus,
  UserRole,
} from '@/constants/event';
import connectDB from '@/lib/db';
import AssistantCounter from '@/models/AssistantCounter';
import AssistantLog from '@/models/AssistantLog';
import GlobalSettings from '@/models/GlobalSettings';
import IntegrityLog from '@/models/IntegrityLog';
import Problem from '@/models/Problem';
import Round from '@/models/Round';
import Team from '@/models/Team';
import TeamRound from '@/models/TeamRound';
import User from '@/models/User';

import {
  GeminiError,
  generateContent,
  verifyApiKey,
  type GeminiReply,
} from '../_integrations/gemini/client';
import type { SessionPayload } from '../_lib/auth';
import { decryptSecret, encryptSecret } from '../_lib/crypto';
import { ApiError, ForbiddenError, UnauthorizedError } from '../_lib/errors';
import { assertSubmissionsNotLocked } from '../_lib/integrity-lock';
import { enforceAiKeyRateLimit } from '../_lib/rate-limit';
import { recordAssistantRequest } from '../_lib/telemetry';
import type {
  AdminLogQuery,
  AssistantSettingsPatch,
  ChatRequest,
} from '../_validators/assistant';
import {
  buildSystemPrompt,
  buildUserPrompt,
  checkRequestIntent,
  filterReply,
  isStatementPaste,
  refusalFor,
  stripStatementOverlap,
  type FilterReason,
} from './assistant-guardrails';
import { roundService } from './round.service';

export class AssistantError extends ApiError {
  constructor(
    status: number,
    message: string,
    public code: string,
    public extra: { retryAfterSeconds?: number; remainingHints?: number | null } = {},
  ) {
    super(status, message);
  }
}

const KEY_REJECTED_MESSAGE = 'Your key was rejected — update it in Profile';
const NO_KEY_MESSAGE = 'Add a Gemini key in Profile to use hints';
const UNAVAILABLE_MESSAGE = 'Assistant unavailable';
const ATTEMPT_TIMEOUT_MS = 20_000;
const TOTAL_DEADLINE_MS = 40_000;
const MODEL_ALERT_WINDOW_MS = 60 * 60 * 1000;
const CSV_ROW_LIMIT = 20_000;
const MODEL_BLOCK_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'LANGUAGE',
]);

// ── Settings ────────────────────────────────────────────────────────────────

function normaliseSettings(raw: unknown): AssistantSettings {
  const defaults = defaultAssistantSettings();
  if (!raw || typeof raw !== 'object') return defaults;

  const stored = raw as Partial<AssistantSettings> & { perRound?: unknown };
  const storedRounds =
    stored.perRound instanceof Map
      ? Object.fromEntries(stored.perRound)
      : ((stored.perRound ?? {}) as Record<string, Partial<AssistantRoundSettings>>);

  const perRound = { ...defaults.perRound };
  for (const round of ASSISTANT_ROUNDS) {
    const value = storedRounds[String(round)];
    perRound[round] = {
      level: value?.level ?? 'off',
      maxMessages: value?.maxMessages ?? null,
      model: value?.model ?? '',
    };
  }

  return {
    enabled: stored.enabled === true,
    model: stored.model || defaults.model,
    fallbackModel: stored.fallbackModel ?? '',
    rateLimitMessages: stored.rateLimitMessages ?? defaults.rateLimitMessages,
    maxSnippetLines: stored.maxSnippetLines ?? defaults.maxSnippetLines,
    testedModels: [...(stored.testedModels ?? [])],
    perRound,
  };
}

export async function loadAssistantSettings(): Promise<AssistantSettings> {
  await connectDB();
  const doc = await GlobalSettings.findOne().select('assistant').lean();
  return normaliseSettings(doc?.assistant);
}

export async function getAdminAssistantSettings() {
  return {
    assistant: await loadAssistantSettings(),
    testKeyConfigured: Boolean(process.env.GEMINI_ADMIN_TEST_KEY),
    encryptionConfigured: isEncryptionConfigured(),
  };
}

function isEncryptionConfigured(): boolean {
  const raw = process.env.AI_KEY_ENCRYPTION_SECRET;
  return Boolean(raw) && Buffer.from(raw as string, 'base64').length === 32;
}

export async function testModel(model: string) {
  const apiKey = process.env.GEMINI_ADMIN_TEST_KEY;
  if (!apiKey) {
    return {
      ok: false as const,
      message: 'GEMINI_ADMIN_TEST_KEY is not set on the server, so models cannot be tested.',
    };
  }

  const startedAt = Date.now();
  try {
    const reply = await generateContent({
      apiKey,
      model,
      systemInstruction: 'Reply with the single word: ok',
      userText: 'ping',
      maxOutputTokens: 512,
    });

    if (!reply.text.trim()) {
      return { ok: false as const, message: 'The model returned no text.' };
    }

    return {
      ok: true as const,
      model,
      latencyMs: Date.now() - startedAt,
      tokens: reply.usage.totalTokens,
    };
  } catch (error) {
    if (!(error instanceof GeminiError)) throw error;
    const message =
      error.kind === 'model_not_found'
        ? `Model "${model}" was not found.`
        : error.kind === 'invalid_key'
          ? 'GEMINI_ADMIN_TEST_KEY was rejected by Gemini.'
          : error.message;
    return { ok: false as const, message };
  }
}

function configuredModels(settings: AssistantSettings): string[] {
  return [
    ...new Set(
      [
        settings.model,
        settings.fallbackModel,
        ...ASSISTANT_ROUNDS.map((round) => settings.perRound[round].model),
      ].filter(Boolean),
    ),
  ];
}

export async function updateAssistantSettings(
  session: SessionPayload,
  patch: AssistantSettingsPatch,
) {
  const current = await loadAssistantSettings();
  const perRound = { ...current.perRound };

  for (const round of ASSISTANT_ROUNDS) {
    const roundPatch = patch.perRound?.[round];
    if (roundPatch) perRound[round] = { ...perRound[round], ...roundPatch };
  }

  const next: AssistantSettings = {
    ...current,
    ...patch,
    perRound,
    testedModels: current.testedModels,
  };

  // A changed model is always re-tested. An unchanged one only needs a past
  // pass before the assistant can be on, so editing a cap needs no test key.
  const previous = new Set(configuredModels(current));
  const tested = new Set(current.testedModels);
  const mustTest = configuredModels(next).filter(
    (model) => !previous.has(model) || (next.enabled && !tested.has(model)),
  );

  const results = await Promise.all(mustTest.map(testModel));
  const failed = results.find((result) => !result.ok);
  if (failed && !failed.ok) {
    throw new ApiError(422, `Settings not saved. ${failed.message}`);
  }

  next.testedModels = [...new Set([...current.testedModels, ...mustTest])];

  await GlobalSettings.findOneAndUpdate(
    {},
    { $set: { assistant: next } },
    { upsert: true, setDefaultsOnInsert: true },
  );

  await IntegrityLog.create({
    userId: session.userId,
    type: 'ADMIN_ACTION',
    details: `HINT_ASSISTANT_SETTINGS_CHANGED: enabled=${next.enabled}, model=${next.model}, levels=${ASSISTANT_ROUNDS.map((round) => `R${round}:${next.perRound[round].level}`).join(' ')}`,
    severity: 'NONE',
  });

  return next;
}

// ── Key management ──────────────────────────────────────────────────────────

function keyView(aiKey?: { last4?: string; validatedAt?: Date | null } | null) {
  return {
    hasKey: Boolean(aiKey?.last4),
    last4: aiKey?.last4 ?? null,
    validatedAt: aiKey?.validatedAt ?? null,
  };
}

export async function getKeyStatus(userId: string) {
  await connectDB();
  const user = await User.findById(userId)
    // Inclusive projection, so the ciphertext never leaves the database here.
    .select('aiKey.last4 aiKey.validatedAt')
    .lean();
  return keyView(user?.aiKey);
}

export async function saveKey(userId: string, apiKey: string) {
  await enforceAiKeyRateLimit(userId);

  try {
    await verifyApiKey(apiKey);
  } catch (error) {
    if (!(error instanceof GeminiError)) throw error;
    throw new AssistantError(
      error.kind === 'unavailable' ? 503 : 400,
      error.kind === 'unavailable'
        ? 'Could not reach Gemini to check this key. Try again.'
        : error.message,
      'KEY_TEST_FAILED',
    );
  }

  const aiKey = {
    provider: 'gemini' as const,
    ...encryptSecret(apiKey, userId),
    last4: apiKey.slice(-4),
    validatedAt: new Date(),
  };

  await connectDB();
  await User.updateOne({ _id: userId }, { $set: { aiKey } });

  return keyView(aiKey);
}

export async function removeKey(userId: string) {
  await connectDB();
  await User.updateOne({ _id: userId }, { $unset: { aiKey: 1 } });
  return keyView(null);
}

// ── Atomic quota and sliding window ─────────────────────────────────────────

type Reservation =
  | { outcome: 'ok'; used: number }
  | { outcome: 'cap'; used: number }
  | { outcome: 'rate'; used: number; retryAfterSeconds: number };

function counterKey(userId: string, roundNumber: number) {
  return `${userId}:${roundNumber}`;
}

async function reserveHint(options: {
  userId: string;
  teamId: string;
  roundNumber: number;
  maxMessages: number | null;
  rateLimit: number;
}): Promise<Reservation> {
  const now = new Date();
  const windowMs = ASSISTANT_LIMITS.rateWindowSeconds * 1000;
  const cutoff = new Date(now.getTime() - windowMs);
  const isOk = { $eq: ['$outcome', 'ok'] };

  const pipeline = [
    {
      $set: {
        userId: new Types.ObjectId(options.userId),
        teamId: new Types.ObjectId(options.teamId),
        roundNumber: options.roundNumber,
        used: { $ifNull: ['$used', 0] },
        blocked: { $ifNull: ['$blocked', 0] },
        rateLimitHits: { $ifNull: ['$rateLimitHits', 0] },
        recent: {
          $filter: {
            input: { $ifNull: ['$recent', []] },
            as: 'sentAt',
            cond: { $gt: ['$$sentAt', cutoff] },
          },
        },
      },
    },
    {
      $set: {
        outcome: {
          $switch: {
            branches: [
              ...(options.maxMessages === null
                ? []
                : [{ case: { $gte: ['$used', options.maxMessages] }, then: 'cap' }]),
              { case: { $gte: [{ $size: '$recent' }, options.rateLimit] }, then: 'rate' },
            ],
            default: 'ok',
          },
        },
      },
    },
    {
      $set: {
        used: { $cond: [isOk, { $add: ['$used', 1] }, '$used'] },
        recent: { $cond: [isOk, { $concatArrays: ['$recent', [now]] }, '$recent'] },
        rateLimitHits: {
          $cond: [
            { $eq: ['$outcome', 'rate'] },
            { $add: ['$rateLimitHits', 1] },
            '$rateLimitHits',
          ],
        },
        updatedAt: now,
      },
    },
  ];

  const collection = AssistantCounter.collection as unknown as {
    findOneAndUpdate: (
      filter: { _id: string },
      update: unknown,
      options: { upsert: boolean; returnDocument: 'after' },
    ) => Promise<{ outcome: 'ok' | 'cap' | 'rate'; used: number; recent: Date[] } | null>;
  };
  const filter = { _id: counterKey(options.userId, options.roundNumber) };
  const updateOptions = { upsert: true, returnDocument: 'after' as const };

  let doc;
  try {
    doc = await collection.findOneAndUpdate(filter, pipeline, updateOptions);
  } catch (error) {
    // Two first-ever requests raced to insert. The loser retries as an update.
    if ((error as { code?: number }).code !== 11000) throw error;
    doc = await collection.findOneAndUpdate(filter, pipeline, updateOptions);
  }

  if (!doc) throw new Error('Hint counter update returned no document');

  if (doc.outcome === 'rate') {
    const oldest = Math.min(...doc.recent.map((sentAt) => new Date(sentAt).getTime()));
    return {
      outcome: 'rate',
      used: doc.used,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now.getTime()) / 1000)),
    };
  }

  return { outcome: doc.outcome, used: doc.used };
}

async function refundHint(userId: string, roundNumber: number) {
  await AssistantCounter.updateOne(
    { _id: counterKey(userId, roundNumber), used: { $gt: 0 } },
    { $inc: { used: -1 } },
  );
}

function remainingHints(maxMessages: number | null, used: number) {
  return maxMessages === null ? null : Math.max(0, maxMessages - used);
}

// ── Status for the IDE ──────────────────────────────────────────────────────

export async function getAssistantStatus(
  session: SessionPayload,
  roundNumber?: AssistantRound,
) {
  const settings = await loadAssistantSettings();

  if (!roundNumber) return { model: settings.model };

  const roundSettings = settings.perRound[roundNumber];
  const model = roundSettings.model || settings.model;
  const isParticipant = session.role === UserRole.PARTICIPANT;
  const round = await Round.findOne({ roundNumber }).select('status').lean();
  const enabled =
    isParticipant && settings.enabled && roundSettings.level !== 'off';

  const [key, counter] = await Promise.all([
    getKeyStatus(session.userId),
    AssistantCounter.findById(counterKey(session.userId, roundNumber))
      .select('used recent')
      .lean(),
  ]);

  const used = counter?.used ?? 0;
  const windowMs = ASSISTANT_LIMITS.rateWindowSeconds * 1000;
  const now = Date.now();
  const recent = (counter?.recent ?? [])
    .map((sentAt) => new Date(sentAt).getTime())
    .filter((sentAt) => sentAt > now - windowMs)
    .sort((a, b) => a - b);
  const retryAfterSeconds =
    recent.length >= settings.rateLimitMessages
      ? Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000))
      : 0;

  return {
    userId: session.userId,
    enabled,
    level: enabled ? roundSettings.level : 'off',
    roundActive: round?.status === RoundStatus.ACTIVE,
    hasKey: key.hasKey,
    keyValid: key.hasKey && Boolean(key.validatedAt),
    model,
    maxMessages: roundSettings.maxMessages,
    used,
    remaining: remainingHints(roundSettings.maxMessages, used),
    rateLimit: {
      messages: settings.rateLimitMessages,
      windowSeconds: ASSISTANT_LIMITS.rateWindowSeconds,
    },
    retryAfterSeconds,
  };
}

// ── Chat ────────────────────────────────────────────────────────────────────

type ProblemText = {
  title: string;
  description: string;
  inputFormat?: string;
  outputFormat?: string;
  constraints?: string;
  round3Constraints?: {
    recursionRequired?: boolean;
    noLoops?: boolean;
    maxLines?: number | null;
  };
};

function statementText(problem: ProblemText): string {
  return [
    problem.title,
    problem.description,
    problem.inputFormat,
    problem.outputFormat,
    problem.constraints,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function round3ConstraintList(problem: ProblemText): string[] {
  const limits = problem.round3Constraints;
  return [
    `Ouroboros: solve using recursion with no loops${limits?.recursionRequired || limits?.noLoops ? ' (required on this problem)' : ''}.`,
    `Short & Sweet: keep the code under the length threshold${limits?.maxLines ? ` of ${limits.maxLines} lines` : ''}.`,
    'One-Shot Wonder: solve the problem correctly on the first submission.',
  ];
}

async function authorizeChat(session: SessionPayload, input: ChatRequest) {
  if (
    session.role !== UserRole.PARTICIPANT ||
    !session.teamId ||
    (session.teamMember !== TeamMember.MEMBER_1 &&
      session.teamMember !== TeamMember.MEMBER_2)
  ) {
    throw new ForbiddenError('The hint assistant is only available to participants.');
  }

  const teamId = session.teamId;
  const teamMember = session.teamMember;
  const settings = await loadAssistantSettings();
  const roundSettings = settings.perRound[input.roundNumber];
  const level = roundSettings.level;

  if (!settings.enabled || level === 'off') {
    throw new AssistantError(403, 'The hint assistant is off for this round.', 'ASSISTANT_OFF');
  }

  const round = await Round.findOne({ roundNumber: input.roundNumber })
    .select('_id status')
    .lean();
  if (round?.status !== RoundStatus.ACTIVE) {
    throw new AssistantError(403, 'This round is not currently active.', 'ROUND_NOT_ACTIVE');
  }

  const team = await Team.findById(teamId).select('status').lean();
  if (!team || team.status === TeamStatus.DISQUALIFIED) {
    throw new AssistantError(403, 'Your team cannot use the assistant.', 'TEAM_BLOCKED');
  }

  await assertSubmissionsNotLocked(session);

  const problem = (await Problem.findById(input.problemId)
    .select('title description inputFormat outputFormat constraints roundNumber round3Constraints')
    .lean()) as (ProblemText & { roundNumber: number }) | null;

  if (!problem || problem.roundNumber !== input.roundNumber) {
    throw new AssistantError(403, 'This problem is not part of the round.', 'PROBLEM_MISMATCH');
  }

  let isHiddenFromUser = false;

  if (input.roundNumber === 2) {
    // Checked first because reading Round 2 state initialises a team's round,
    // and a chat request must never start a team's clock.
    const teamRound = await TeamRound.findOne({ teamId, roundId: round._id })
      .select('status')
      .lean();
    if (teamRound?.status !== TeamRoundStatus.IN_PROGRESS) {
      throw new AssistantError(403, 'Your editor is locked right now.', 'EDITOR_LOCKED');
    }

    const scoped = {
      roundNumber: 2 as const,
      actor: { userId: session.userId, teamId, teamMember },
    };
    await roundService.applyLazyPhaseHandover(scoped);
    const state = await roundService.getState(scoped);

    if (!state.allowedActions.canEditCode || state.member2Submitted) {
      throw new AssistantError(403, 'Your editor is locked right now.', 'EDITOR_LOCKED');
    }

    const { questions } = await roundService.getQuestions(scoped);
    const current = questions.find(
      (question) => question.questionNumber === state.currentQuestionNumber,
    );
    if (String(current?.problemId) !== input.problemId) {
      throw new AssistantError(403, 'This is not your active question.', 'PROBLEM_MISMATCH');
    }

    isHiddenFromUser =
      !state.allowedActions.canSeeProblem ||
      (teamMember === TeamMember.MEMBER_2 && ROUND_2_CONFIG.problemHiddenFromMember2);
  } else {
    const path = input.roundNumber === 1 ? 'round1' : 'round3';
    const assigned = await TeamRound.exists({
      teamId: new Types.ObjectId(teamId),
      [`${path}.problems.problemId`]: new Types.ObjectId(input.problemId),
    });
    if (!assigned) {
      throw new AssistantError(403, 'This problem is not assigned to your team.', 'PROBLEM_MISMATCH');
    }
  }

  return {
    settings,
    roundSettings,
    level,
    problem,
    teamId,
    teamMember,
    isHiddenFromUser,
    commentsProhibited: input.roundNumber === 2 && ROUND_2_CONFIG.commentsProhibited,
  };
}

async function callGemini(options: {
  apiKey: string;
  model: string;
  fallbackModel: string;
  systemInstruction: string;
  userText: string;
}): Promise<{ reply: GeminiReply; model: string }> {
  const deadline = Date.now() + TOTAL_DEADLINE_MS;

  const attempt = async (model: string) => {
    const remaining = deadline - Date.now();
    if (remaining < 1000) {
      throw new GeminiError('unavailable', 0, 'Gemini took too long to respond.');
    }
    const reply = await generateContent({
      apiKey: options.apiKey,
      model,
      systemInstruction: options.systemInstruction,
      userText: options.userText,
      maxOutputTokens: ASSISTANT_LIMITS.maxOutputTokens,
      timeoutMs: Math.min(ATTEMPT_TIMEOUT_MS, remaining),
    });
    return { reply, model };
  };

  let failure: unknown;

  try {
    return await attempt(options.model);
  } catch (error) {
    failure = error;
  }

  if (failure instanceof GeminiError && failure.kind === 'unavailable') {
    try {
      return await attempt(options.model);
    } catch (error) {
      failure = error;
    }
  }

  if (
    failure instanceof GeminiError &&
    (failure.kind === 'unavailable' || failure.kind === 'model_not_found') &&
    options.fallbackModel &&
    options.fallbackModel !== options.model
  ) {
    return attempt(options.fallbackModel);
  }

  throw failure;
}

type LogEntry = {
  assistantReply: string;
  blockedReply?: string | null;
  filtered: boolean;
  filterReason?: string | null;
  consumedHint: boolean;
  errorCode?: string | null;
  model: string;
  tokenUsage?: GeminiReply['usage'];
};

export type ChatResponse = {
  reply: string;
  filtered: boolean;
  remainingHints: number | null;
  maxMessages: number | null;
};

/**
 * `schedule` runs work after the response is sent. The route passes Next's
 * after(), which keeps the instance alive until the audit row is written.
 */
export async function runChat(
  session: SessionPayload,
  input: ChatRequest,
  schedule: (task: () => Promise<void>) => void,
): Promise<ChatResponse> {
  const startedAt = Date.now();
  const context = await authorizeChat(session, input);
  const { settings, roundSettings, problem, teamId, teamMember } = context;
  const level = context.level as 'syntax' | 'nudge';
  const isHidden = context.isHiddenFromUser;
  const statement = statementText(problem);

  const user = await User.findById(session.userId).select('+aiKey isActive').lean();
  if (!user || user.isActive === false) throw new UnauthorizedError();
  if (!user.aiKey?.ciphertext) {
    throw new AssistantError(400, NO_KEY_MESSAGE, 'NO_KEY');
  }
  if (!user.aiKey.validatedAt) {
    throw new AssistantError(403, KEY_REJECTED_MESSAGE, 'KEY_REJECTED');
  }
  const storedCiphertext = user.aiKey.ciphertext;

  const markKeyInvalid = () =>
    User.updateOne(
      // Matching the ciphertext avoids invalidating a key replaced meanwhile.
      { _id: session.userId, 'aiKey.ciphertext': storedCiphertext },
      { $set: { 'aiKey.validatedAt': null } },
    );

  let apiKey: string;
  try {
    apiKey = decryptSecret(
      {
        ciphertext: storedCiphertext,
        iv: user.aiKey.iv,
        authTag: user.aiKey.authTag,
      },
      session.userId,
    );
  } catch (error) {
    if (error instanceof ApiError) throw error;
    await markKeyInvalid();
    throw new AssistantError(403, KEY_REJECTED_MESSAGE, 'KEY_REJECTED');
  }

  const reservation = await reserveHint({
    userId: session.userId,
    teamId,
    roundNumber: input.roundNumber,
    maxMessages: roundSettings.maxMessages,
    rateLimit: settings.rateLimitMessages,
  });

  if (reservation.outcome === 'cap') {
    throw new AssistantError(
      429,
      `You've used all ${roundSettings.maxMessages} hints for this round`,
      'CAP_REACHED',
      { remainingHints: 0 },
    );
  }
  if (reservation.outcome === 'rate') {
    throw new AssistantError(
      429,
      `Wait ${reservation.retryAfterSeconds}s before asking again`,
      'RATE_LIMITED',
      {
        retryAfterSeconds: reservation.retryAfterSeconds,
        remainingHints: remainingHints(roundSettings.maxMessages, reservation.used),
      },
    );
  }

  let remaining = remainingHints(roundSettings.maxMessages, reservation.used);
  let message = input.message;
  let code = input.includeCode ? input.code : undefined;
  let lastError = input.lastError;
  let inputStripped = false;

  if (isHidden) {
    for (const [value, assign] of [
      [message, (text: string) => { message = text; }],
      [code, (text: string) => { code = text; }],
      [lastError, (text: string) => { lastError = text; }],
    ] as const) {
      if (!value) continue;
      const result = stripStatementOverlap(value, statement);
      if (result.stripped) {
        assign(result.text);
        inputStripped = true;
      }
    }
  }

  const log = (entry: LogEntry) => {
    const row = {
      userId: session.userId,
      teamId,
      teamMember,
      roundNumber: input.roundNumber,
      problemId: input.problemId,
      userMessage: input.message,
      includedCode: Boolean(input.includeCode && input.code),
      includedError: Boolean(input.lastError),
      inputStripped,
      latencyMs: Date.now() - startedAt,
      ...entry,
    };

    recordAssistantRequest({
      outcome: entry.errorCode ? 'error' : entry.filtered ? 'filtered' : 'ok',
      reason: entry.errorCode ?? entry.filterReason,
      model: entry.model,
      latencyMs: row.latencyMs,
      userId: session.userId,
      teamId: String(teamId),
      roundNumber: input.roundNumber,
    });

    schedule(async () => {
      try {
        await AssistantLog.create(row);
      } catch {
        try {
          await AssistantLog.create(row);
        } catch (error) {
          console.error(
            '[assistant] audit log write failed',
            (error as Error).name,
          );
        }
      }

      if (entry.filtered) {
        await AssistantCounter.updateOne(
          { _id: counterKey(session.userId, input.roundNumber) },
          { $inc: { blocked: 1 } },
        ).catch(() => undefined);
      }
    });
  };

  const respondRefusal = (reason: FilterReason, model: string, extra?: Partial<LogEntry>) => {
    const reply = refusalFor(reason);
    log({
      assistantReply: reply,
      filtered: true,
      filterReason: reason,
      consumedHint: true,
      model,
      ...extra,
    });
    return {
      reply,
      filtered: true,
      remainingHints: remaining,
      maxMessages: roundSettings.maxMessages,
    };
  };

  const primaryModel = roundSettings.model || settings.model;

  // Clear-cut requests are refused here, which saves the participant's quota.
  const intent = checkRequestIntent(input.message, {
    roundNumber: input.roundNumber,
    isHiddenFromUser: isHidden,
  });
  if (intent) return respondRefusal(intent, primaryModel);

  if (!isHidden && isStatementPaste(input.message, statement)) {
    return respondRefusal('statement_paste', primaryModel);
  }
  if (
    isHidden &&
    inputStripped &&
    (message.replace(/\[removed\]/g, ' ').match(/[\p{L}\p{N}_]+/gu) ?? []).length < 3
  ) {
    return respondRefusal('statement_paste', primaryModel);
  }

  const systemInstruction = buildSystemPrompt({
    level,
    roundNumber: input.roundNumber,
    maxSnippetLines: settings.maxSnippetLines,
    hideStatement: isHidden,
    commentsProhibited: context.commentsProhibited,
    round3Constraints: input.roundNumber === 3 ? round3ConstraintList(problem) : [],
  });
  const userText = buildUserPrompt({
    message,
    code,
    lastError,
    // Never built for a user who isn't allowed to see the statement.
    problemContext: isHidden ? null : statement,
  });

  let result: Awaited<ReturnType<typeof callGemini>>;

  try {
    result = await callGemini({
      apiKey,
      model: primaryModel,
      fallbackModel: settings.fallbackModel,
      systemInstruction,
      userText,
    });
  } catch (error) {
    if (!(error instanceof GeminiError)) {
      await refundHint(session.userId, input.roundNumber);
      throw error;
    }

    await refundHint(session.userId, input.roundNumber);
    remaining = remainingHints(roundSettings.maxMessages, reservation.used - 1);
    log({
      assistantReply: '',
      filtered: false,
      consumedHint: false,
      errorCode: error.kind,
      model: primaryModel,
    });

    if (error.kind === 'invalid_key') {
      await markKeyInvalid();
      throw new AssistantError(403, KEY_REJECTED_MESSAGE, 'KEY_REJECTED', { remainingHints: remaining });
    }
    if (error.kind === 'quota') {
      throw new AssistantError(
        429,
        'Your Gemini free-tier limit is reached, try again in a minute',
        'GEMINI_QUOTA',
        { remainingHints: remaining },
      );
    }
    if (error.kind === 'model_unavailable_on_key') {
      throw new AssistantError(
        429,
        "This model isn't available on your key — tell an organiser",
        'MODEL_UNAVAILABLE',
        { remainingHints: remaining },
      );
    }
    throw new AssistantError(503, UNAVAILABLE_MESSAGE, 'UNAVAILABLE', { remainingHints: remaining });
  }

  const { reply, model } = result;

  if (
    reply.blockReason ||
    (reply.finishReason && MODEL_BLOCK_REASONS.has(reply.finishReason))
  ) {
    return respondRefusal('model_blocked', model, {
      blockedReply: reply.text || null,
      tokenUsage: reply.usage,
    });
  }

  if (!reply.text.trim()) {
    await refundHint(session.userId, input.roundNumber);
    remaining = remainingHints(roundSettings.maxMessages, reservation.used - 1);
    log({
      assistantReply: '',
      filtered: false,
      consumedHint: false,
      errorCode: 'empty_reply',
      model,
      tokenUsage: reply.usage,
    });
    throw new AssistantError(503, UNAVAILABLE_MESSAGE, 'UNAVAILABLE', { remainingHints: remaining });
  }

  const filtered = filterReply(reply.text, {
    maxSnippetLines: settings.maxSnippetLines,
    commentsProhibited: context.commentsProhibited,
    hiddenStatement: isHidden ? statement : null,
  });

  if (!filtered.ok) {
    return respondRefusal(filtered.reason, model, {
      blockedReply: reply.text,
      tokenUsage: reply.usage,
    });
  }

  log({
    assistantReply: filtered.text,
    filtered: false,
    consumedHint: true,
    model,
    tokenUsage: reply.usage,
  });

  return {
    reply: filtered.text,
    filtered: false,
    remainingHints: remaining,
    maxMessages: roundSettings.maxMessages,
  };
}

// ── Admin usage, transcripts and export ─────────────────────────────────────

function logFilter(query: AdminLogQuery) {
  return {
    ...(query.round ? { roundNumber: query.round } : {}),
    ...(query.teamId ? { teamId: new Types.ObjectId(query.teamId) } : {}),
    ...(query.userId ? { userId: new Types.ObjectId(query.userId) } : {}),
    ...(query.problemId ? { problemId: new Types.ObjectId(query.problemId) } : {}),
  };
}

type UsageRow = {
  userId: string;
  name: string;
  email: string;
  teamId: string;
  teamName: string;
  teamMember: string;
  roundNumber: number;
  messages: number;
  failed: number;
  tokensIn: number;
  tokensOut: number;
  blocked: number;
  rateLimitHits: number;
  lastMessageAt: string;
};

export async function getUsage(query: AdminLogQuery) {
  await connectDB();

  const grouped = await AssistantLog.aggregate<Omit<UsageRow, 'rateLimitHits'>>([
    { $match: logFilter(query) },
    {
      $group: {
        _id: { userId: '$userId', roundNumber: '$roundNumber' },
        teamId: { $last: '$teamId' },
        teamMember: { $last: '$teamMember' },
        messages: { $sum: { $cond: ['$consumedHint', 1, 0] } },
        failed: { $sum: { $cond: ['$consumedHint', 0, 1] } },
        tokensIn: { $sum: { $ifNull: ['$tokenUsage.inputTokens', 0] } },
        tokensOut: { $sum: { $ifNull: ['$tokenUsage.outputTokens', 0] } },
        blocked: { $sum: { $cond: ['$filtered', 1, 0] } },
        lastMessageAt: { $max: '$createdAt' },
      },
    },
    // $lookup ignores select:false, so these projections keep aiKey out.
    {
      $lookup: {
        from: 'users',
        localField: '_id.userId',
        foreignField: '_id',
        pipeline: [{ $project: { name: 1, email: 1 } }],
        as: 'user',
      },
    },
    {
      $lookup: {
        from: 'teams',
        localField: 'teamId',
        foreignField: '_id',
        pipeline: [{ $project: { name: 1 } }],
        as: 'team',
      },
    },
    {
      $project: {
        _id: 0,
        userId: { $toString: '$_id.userId' },
        roundNumber: '$_id.roundNumber',
        teamId: { $toString: '$teamId' },
        teamMember: 1,
        messages: 1,
        failed: 1,
        tokensIn: 1,
        tokensOut: 1,
        blocked: 1,
        lastMessageAt: 1,
        name: { $ifNull: [{ $first: '$user.name' }, 'Unknown'] },
        email: { $ifNull: [{ $first: '$user.email' }, ''] },
        teamName: { $ifNull: [{ $first: '$team.name' }, 'Unknown'] },
      },
    },
    { $sort: { lastMessageAt: -1 } },
  ]);

  const counters = await AssistantCounter.find({
    _id: { $in: grouped.map((row) => counterKey(row.userId, row.roundNumber)) },
  })
    .select('rateLimitHits')
    .lean();
  const hits = new Map(counters.map((counter) => [counter._id, counter.rateLimitHits ?? 0]));

  const allRows: UsageRow[] = grouped.map((row) => ({
    ...row,
    rateLimitHits: hits.get(counterKey(row.userId, row.roundNumber)) ?? 0,
  }));

  const totalMessages = allRows.reduce((sum, row) => sum + row.messages, 0);
  const totalBlocked = allRows.reduce((sum, row) => sum + row.blocked, 0);
  const perRound = ASSISTANT_ROUNDS.map((roundNumber) => {
    const rows = allRows.filter((row) => row.roundNumber === roundNumber);
    return {
      roundNumber,
      messages: rows.reduce((sum, row) => sum + row.messages, 0),
      tokensIn: rows.reduce((sum, row) => sum + row.tokensIn, 0),
      tokensOut: rows.reduce((sum, row) => sum + row.tokensOut, 0),
    };
  });

  const [teamIds, problemIds, modelAlerts] = await Promise.all([
    AssistantLog.distinct('teamId'),
    AssistantLog.distinct('problemId'),
    AssistantLog.aggregate<{ model: string; attempts: number; users: number; lastAt: Date }>([
      {
        $match: {
          errorCode: 'model_unavailable_on_key',
          createdAt: { $gte: new Date(Date.now() - MODEL_ALERT_WINDOW_MS) },
        },
      },
      {
        $group: {
          _id: '$model',
          attempts: { $sum: 1 },
          userIds: { $addToSet: '$userId' },
          lastAt: { $max: '$createdAt' },
        },
      },
      {
        $project: {
          _id: 0,
          model: '$_id',
          attempts: 1,
          users: { $size: '$userIds' },
          lastAt: 1,
        },
      },
    ]),
  ]);

  const [teams, problems] = await Promise.all([
    Team.find({ _id: { $in: teamIds } }).select('name').sort({ name: 1 }).lean(),
    Problem.find({ _id: { $in: problemIds } }).select('title roundNumber').sort({ roundNumber: 1, title: 1 }).lean(),
  ]);

  return {
    rows: query.blockedOnly ? allRows.filter((row) => row.blocked > 0) : allRows,
    totals: {
      perRound,
      messages: totalMessages,
      activeUsers: new Set(allRows.map((row) => row.userId)).size,
      blocked: totalBlocked,
      blockedRate: totalMessages === 0 ? 0 : totalBlocked / totalMessages,
    },
    filters: {
      teams: teams.map((team) => ({ id: String(team._id), name: team.name })),
      problems: problems.map((problem) => ({
        id: String(problem._id),
        title: problem.title,
        roundNumber: problem.roundNumber,
      })),
    },
    modelAlerts,
  };
}

export async function getLogs(query: AdminLogQuery) {
  await connectDB();

  const rows = await AssistantLog.find({
    ...logFilter(query),
    ...(query.blockedOnly ? { filtered: true } : {}),
  })
    .sort({ createdAt: -1 })
    .limit(query.format === 'csv' ? CSV_ROW_LIMIT : query.limit)
    .populate('userId', 'name')
    .populate('teamId', 'name')
    .populate('problemId', 'title')
    .lean();

  return rows.map((row) => {
    const user = row.userId as unknown as { _id: unknown; name?: string } | null;
    const team = row.teamId as unknown as { _id: unknown; name?: string } | null;
    const problem = row.problemId as unknown as { _id: unknown; title?: string } | null;

    return {
      id: String(row._id),
      userId: user ? String(user._id) : '',
      userName: user?.name ?? 'Unknown',
      teamId: team ? String(team._id) : '',
      teamName: team?.name ?? 'Unknown',
      teamMember: row.teamMember,
      roundNumber: row.roundNumber,
      problemId: problem ? String(problem._id) : '',
      problemTitle: problem?.title ?? 'Unknown',
      userMessage: row.userMessage,
      includedCode: row.includedCode,
      includedError: row.includedError,
      assistantReply: row.assistantReply,
      blockedReply: row.blockedReply,
      filtered: row.filtered,
      filterReason: row.filterReason,
      inputStripped: row.inputStripped,
      consumedHint: row.consumedHint,
      errorCode: row.errorCode,
      model: row.model,
      latencyMs: row.latencyMs,
      tokensIn: row.tokenUsage?.inputTokens ?? 0,
      tokensOut: row.tokenUsage?.outputTokens ?? 0,
      createdAt: (row as unknown as { createdAt: Date }).createdAt,
    };
  });
}

export async function clearLogs(session: SessionPayload, roundNumber?: number) {
  await connectDB();
  const filter = roundNumber ? { roundNumber } : {};
  const { deletedCount } = await AssistantLog.deleteMany(filter);

  // `used` and the rate window stay, so clearing logs never refunds hints.
  await AssistantCounter.updateMany(filter, { $set: { blocked: 0, rateLimitHits: 0 } });

  await IntegrityLog.create({
    userId: session.userId,
    type: 'ADMIN_ACTION',
    details: `HINT_ASSISTANT_LOGS_CLEARED: ${deletedCount} rows (${roundNumber ? `round ${roundNumber}` : 'all rounds'})`,
    severity: 'NONE',
  });

  return { deleted: deletedCount };
}

export async function getIntegrityUsage() {
  const rows = await AssistantCounter.aggregate<{
    _id: Types.ObjectId;
    used: number;
    blocked: number;
  }>([
    {
      $group: {
        _id: '$userId',
        used: { $sum: '$used' },
        blocked: { $sum: '$blocked' },
      },
    },
  ]);

  return new Map(
    rows.map((row) => [String(row._id), { used: row.used, blocked: row.blocked }]),
  );
}

// Neutralises spreadsheet formulas, since transcripts hold participant text.
function csvCell(value: unknown): string {
  const raw = value instanceof Date ? value.toISOString() : String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}
