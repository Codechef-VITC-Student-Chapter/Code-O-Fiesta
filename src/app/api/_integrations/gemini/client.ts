import { APPROVED_MODELS } from '@/config/assistant';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_TIMEOUT_MS = 20_000;

export type GeminiErrorKind =
  | 'invalid_key'
  | 'quota'
  | 'model_unavailable_on_key'
  | 'model_not_found'
  | 'unavailable'
  | 'bad_request';

export class GeminiError extends Error {
  constructor(
    public kind: GeminiErrorKind,
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GeminiError';
  }
}

export type GeminiUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
};

export type GeminiReply = {
  text: string;
  finishReason: string | null;
  blockReason: string | null;
  usage: GeminiUsage;
};

type GeminiErrorBody = {
  error?: {
    message?: string;
    status?: string;
    details?: Array<{
      reason?: string;
      violations?: Array<{ quotaValue?: string }>;
    }>;
  };
};

// Google's messages don't normally echo the key, but this text reaches the
// browser and logs, so anything shaped like a key is removed regardless.
function scrub(message: string): string {
  return message.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]').slice(0, 300);
}

function classify(status: number, body: GeminiErrorBody): GeminiError {
  const message = scrub(body.error?.message || `Gemini returned HTTP ${status}`);
  const details = body.error?.details ?? [];
  const reasons = details.map((detail) => detail.reason ?? '');

  // Gemini reports a bad key as HTTP 400 with this reason, not as 401.
  if (
    status === 401 ||
    status === 403 ||
    reasons.some((reason) => reason.startsWith('API_KEY_'))
  ) {
    return new GeminiError('invalid_key', status, message);
  }

  if (status === 429) {
    const zeroLimit =
      /\blimit:\s*0\b/i.test(message) ||
      details.some((detail) =>
        detail.violations?.some((violation) => violation.quotaValue === '0'),
      );
    return new GeminiError(
      zeroLimit ? 'model_unavailable_on_key' : 'quota',
      status,
      message,
    );
  }

  if (status === 404) return new GeminiError('model_not_found', status, message);
  if (status === 408 || status >= 500) {
    return new GeminiError('unavailable', status, message);
  }

  return new GeminiError('bad_request', status, message);
}

async function request(
  path: string,
  apiKey: string,
  timeoutMs: number,
  init?: { body: unknown },
): Promise<unknown> {
  let response: Response;

  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: init ? 'POST' : 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'x-goog-api-key': apiKey,
        ...(init ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    // The original error is dropped on purpose so request details can't leak.
    throw new GeminiError('unavailable', 0, 'Could not reach Gemini.');
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    if (response.ok) {
      throw new GeminiError('unavailable', response.status, 'Gemini sent an unreadable response.');
    }
  }

  if (!response.ok) {
    throw classify(response.status, (body ?? {}) as GeminiErrorBody);
  }

  return body;
}

/** Confirms a key works without spending any generation quota. */
export async function verifyApiKey(apiKey: string): Promise<void> {
  await request('/models?pageSize=1', apiKey, DEFAULT_TIMEOUT_MS);
}

export async function generateContent(options: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userText: string;
  maxOutputTokens: number;
  timeoutMs?: number;
}): Promise<GeminiReply> {
  const thinkingLevel = APPROVED_MODELS.find(
    (model) => model.id === options.model,
  )?.thinkingLevel;

  const raw = (await request(
    `/models/${encodeURIComponent(options.model)}:generateContent`,
    options.apiKey,
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    {
      body: {
        systemInstruction: { parts: [{ text: options.systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: options.userText }] }],
        generationConfig: {
          maxOutputTokens: options.maxOutputTokens,
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
        },
      },
    },
  )) as {
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
    promptFeedback?: { blockReason?: string };
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      thoughtsTokenCount?: number;
      totalTokenCount?: number;
    };
  };

  const candidate = raw.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
  const usage = raw.usageMetadata ?? {};
  const outputTokens =
    (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);

  return {
    text,
    finishReason: candidate?.finishReason ?? null,
    blockReason: raw.promptFeedback?.blockReason ?? null,
    usage: {
      inputTokens: usage.promptTokenCount ?? 0,
      outputTokens,
      totalTokens:
        usage.totalTokenCount ?? (usage.promptTokenCount ?? 0) + outputTokens,
    },
  };
}
