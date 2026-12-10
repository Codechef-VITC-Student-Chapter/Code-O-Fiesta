import { createHash, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';

import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from 'prom-client';

export type EventLevel = 'info' | 'warn' | 'error';

// Event fields are stored in Loki and visible to anyone with Grafana access.
// Use ids and enums only: never source code, stdin, emails, chat text or keys.
export type EventFields = Record<string, string | number | boolean | null | undefined>;

type PendingEvent = {
  event: string;
  level: EventLevel;
  timestamp: string;
  line: string;
};

const ACTIVE_USER_WINDOW_MS = 5 * 60 * 1000;
const MAX_ROUTE_LABELS = 150;
const MAX_PENDING_EVENTS = 5000;
const MAX_EVENT_BATCH = 500;
const EVENT_FLUSH_MS = 1000;
const LATENCY_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];

function createState() {
  const registry = new Registry();
  const registers = [registry];

  return {
    registry,
    started: false,
    activeUsers: new Map<string, number>(),
    knownRoutes: new Set<string>(),
    pendingEvents: [] as PendingEvent[],
    flushTimer: null as NodeJS.Timeout | null,
    eventSequence: 0,

    httpRequests: new Counter({
      name: 'cof_http_requests_total',
      help: 'API requests by route and status class.',
      labelNames: ['method', 'route', 'status_class'] as const,
      registers,
    }),
    httpDuration: new Histogram({
      name: 'cof_http_request_duration_seconds',
      help: 'API request duration.',
      labelNames: ['method', 'route'] as const,
      buckets: LATENCY_BUCKETS,
      registers,
    }),
    httpInFlight: new Gauge({
      name: 'cof_http_requests_in_flight',
      help: 'API requests currently being served.',
      registers,
    }),
    activeUsersGauge: new Gauge({
      name: 'cof_active_users',
      help: 'Participants with an authenticated request in the last 5 minutes.',
      registers,
    }),
    logins: new Counter({
      name: 'cof_logins_total',
      help: 'Participant login attempts by outcome.',
      labelNames: ['outcome'] as const,
      registers,
    }),
    codeRuns: new Counter({
      name: 'cof_code_runs_total',
      help: 'Code runs by language, mode and verdict.',
      labelNames: ['language', 'mode', 'verdict'] as const,
      registers,
    }),
    submissions: new Counter({
      name: 'cof_submissions_total',
      help: 'Accepted-for-judging submissions by language and round.',
      labelNames: ['language', 'round'] as const,
      registers,
    }),
    verdicts: new Counter({
      name: 'cof_submission_verdicts_total',
      help: 'Final submission verdicts by language.',
      labelNames: ['language', 'verdict'] as const,
      registers,
    }),
    assistantRequests: new Counter({
      name: 'cof_assistant_requests_total',
      help: 'Hint assistant requests by outcome.',
      labelNames: ['outcome'] as const,
      registers,
    }),
    judge0Calls: new Histogram({
      name: 'cof_judge0_call_duration_seconds',
      help: 'Calls from the app to Judge0.',
      labelNames: ['op', 'outcome'] as const,
      buckets: LATENCY_BUCKETS,
      registers,
    }),
    judge0Up: new Gauge({
      name: 'cof_judge0_up',
      help: '1 when the Judge0 workers endpoint responded on the last scrape.',
      registers,
    }),
    judge0Queue: new Gauge({
      name: 'cof_judge0_queue_depth',
      help: 'Submissions waiting in the Judge0 queue.',
      registers,
    }),
    judge0Workers: new Gauge({
      name: 'cof_judge0_workers',
      help: 'Judge0 workers by state.',
      labelNames: ['state'] as const,
      registers,
    }),
    eventsDropped: new Counter({
      name: 'cof_events_dropped_total',
      help: 'Events discarded because the send buffer was full.',
      registers,
    }),
  };
}

type TelemetryState = ReturnType<typeof createState>;

// Route bundles can each evaluate this module, so state lives on globalThis.
const globalStore = globalThis as typeof globalThis & {
  __cofTelemetry?: TelemetryState;
};
const state = (globalStore.__cofTelemetry ??= createState());

function lokiUrl() {
  return process.env.LOKI_URL?.replace(/\/$/, '') || null;
}

async function flushEvents() {
  state.flushTimer = null;
  const url = lokiUrl();
  const batch = state.pendingEvents.splice(0, MAX_EVENT_BATCH);
  if (!url || batch.length === 0) return;

  const streams = new Map<
    string,
    { stream: Record<string, string>; values: [string, string][] }
  >();
  for (const item of batch) {
    const key = `${item.level}|${item.event}`;
    const entry = streams.get(key) ?? {
      stream: { service: 'app', level: item.level, event: item.event },
      values: [],
    };
    entry.values.push([item.timestamp, item.line]);
    streams.set(key, entry);
  }

  try {
    const response = await fetch(`${url}/loki/api/v1/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ streams: [...streams.values()] }),
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error(`Loki responded ${response.status}`);
  } catch {
    // Keep the events in the container log if Loki is unavailable.
    for (const item of batch) console.log(item.line);
  }

  if (state.pendingEvents.length > 0) scheduleFlush();
}

function scheduleFlush() {
  if (state.flushTimer) return;
  state.flushTimer = setTimeout(() => void flushEvents(), EVENT_FLUSH_MS);
  state.flushTimer.unref();
}

export function logEvent(
  event: string,
  fields: EventFields = {},
  level: EventLevel = 'info',
) {
  const now = Date.now();
  const line = JSON.stringify({
    ts: new Date(now).toISOString(),
    level,
    event,
    ...fields,
  });

  if (!lokiUrl()) {
    console.log(line);
    return;
  }
  if (state.pendingEvents.length >= MAX_PENDING_EVENTS) {
    state.eventsDropped.inc();
    return;
  }

  // Loki discards identical lines with identical timestamps, so make each unique.
  state.eventSequence = (state.eventSequence + 1) % 1_000_000;
  state.pendingEvents.push({
    event,
    level,
    line,
    timestamp: `${now}${String(state.eventSequence).padStart(6, '0')}`,
  });
  scheduleFlush();
}

function routeLabel(path: string, status: number) {
  const route = path
    .replace(/\/[0-9a-f]{24}(?=\/|$)/gi, '/:id')
    .replace(/\/sub_\d+(?=\/|$)/g, '/:id')
    .replace(/\/\d+(?=\/|$)/g, '/:n');

  if (state.knownRoutes.has(route)) return route;
  // Scanners probing random URLs must not create unbounded metric series.
  if (status === 404 || state.knownRoutes.size >= MAX_ROUTE_LABELS) return 'unmatched';
  state.knownRoutes.add(route);
  return route;
}

function observeRequest(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url ?? '').split('?')[0];
  if (!path.startsWith('/api/') || path === '/api/metrics' || path === '/api/health') {
    return;
  }

  const method = req.method ?? 'GET';
  const startedAt = performance.now();
  state.httpInFlight.inc();

  res.once('close', () => {
    state.httpInFlight.dec();
    const seconds = (performance.now() - startedAt) / 1000;
    const status = res.statusCode;
    const route = routeLabel(path, status);
    const statusClass = res.writableFinished ? `${Math.floor(status / 100)}xx` : 'aborted';
    const durationMs = Math.round(seconds * 1000);

    state.httpRequests.inc({ method, route, status_class: statusClass });
    state.httpDuration.observe({ method, route }, seconds);

    if (status >= 500) {
      logEvent('http.server_error', { method, route, status, durationMs }, 'error');
    }

    const isAdminRoute = route.startsWith('/api/admin/') || route === '/api/auth/admin-login';
    if (isAdminRoute && method !== 'GET') {
      logEvent(
        'admin.action',
        { method, route, status, durationMs },
        status >= 400 ? 'warn' : 'info',
      );
    }
  });
}

export function startTelemetry() {
  if (state.started) return;
  state.started = true;

  collectDefaultMetrics({ register: state.registry, prefix: 'cof_' });

  const originalEmit = http.Server.prototype.emit;
  http.Server.prototype.emit = function emit(
    this: http.Server,
    event: string,
    ...args: unknown[]
  ) {
    if (event === 'request') {
      observeRequest(args[0] as IncomingMessage, args[1] as ServerResponse);
    }
    return Reflect.apply(originalEmit, this, [event, ...args]);
  } as typeof http.Server.prototype.emit;

  logEvent('app.started', { nodeEnv: process.env.NODE_ENV });
}

export function markUserActive(userId: string) {
  state.activeUsers.set(userId, Date.now());
}

export function isMetricsRequestAuthorized(header: string | null, token: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header ?? ''), digest(`Bearer ${token}`));
}

export function recordLogin(
  outcome: 'success' | 'rejected' | 'rate_limited' | 'error',
  fields: EventFields = {},
) {
  state.logins.inc({ outcome });
  logEvent(
    'auth.login',
    { outcome, ...fields },
    outcome === 'success' ? 'info' : outcome === 'error' ? 'error' : 'warn',
  );
}

export function recordCodeRun(input: {
  userId: string;
  teamId?: string | null;
  language: string;
  mode: string;
  verdict: string;
  testCases: number;
  judge0Ms: number;
}) {
  const mode = input.mode === 'custom' || input.mode === 'examples' ? input.mode : 'other';
  state.codeRuns.inc({ language: input.language, mode, verdict: input.verdict });
  logEvent('code.run', { ...input, mode });
}

export function recordSubmission(input: {
  submissionId: string;
  userId: string;
  teamId: string;
  problemId: string;
  language: string;
  round: number;
  testCases: number;
}) {
  state.submissions.inc({ language: input.language, round: String(input.round) });
  logEvent('submission.created', input);
}

export function recordVerdict(input: {
  submissionId: string;
  teamId?: string | null;
  language: string;
  verdict: string;
  testsPassed: number;
  totalTests: number;
  timeMs: number;
  memoryKb: number;
}) {
  state.verdicts.inc({ language: input.language, verdict: input.verdict });
  logEvent('submission.judged', input);
}

export function recordAssistantRequest(input: {
  outcome: 'ok' | 'filtered' | 'error';
  reason?: string | null;
  model: string;
  latencyMs: number;
  userId: string;
  teamId: string;
  roundNumber: number;
}) {
  state.assistantRequests.inc({ outcome: input.outcome });
  logEvent('assistant.request', input, input.outcome === 'error' ? 'warn' : 'info');
}

export async function observeJudge0Call(
  op: 'submit' | 'submit_batch' | 'poll',
  call: () => Promise<Response>,
) {
  const stop = state.judge0Calls.startTimer({ op });
  try {
    const response = await call();
    stop({ outcome: response.ok ? 'ok' : 'http_error' });
    if (!response.ok) {
      logEvent('judge0.call_failed', { op, status: response.status }, 'error');
    }
    return response;
  } catch (error) {
    stop({ outcome: 'network_error' });
    logEvent(
      'judge0.call_failed',
      { op, error: error instanceof Error ? error.name : 'unknown' },
      'error',
    );
    throw error;
  }
}

export async function refreshJudge0Health(
  fetchWorkers: () => Promise<
    { size: number; available: number; idle: number; working: number; paused: number }[]
  >,
) {
  state.judge0Queue.reset();
  state.judge0Workers.reset();
  try {
    const queues = await fetchWorkers();
    const total = (pick: (queue: (typeof queues)[number]) => number) =>
      queues.reduce((sum, queue) => sum + (pick(queue) || 0), 0);

    state.judge0Up.set(1);
    state.judge0Queue.set(total((queue) => queue.size));
    state.judge0Workers.set({ state: 'available' }, total((queue) => queue.available));
    state.judge0Workers.set({ state: 'idle' }, total((queue) => queue.idle));
    state.judge0Workers.set({ state: 'working' }, total((queue) => queue.working));
    state.judge0Workers.set({ state: 'paused' }, total((queue) => queue.paused));
  } catch {
    state.judge0Up.set(0);
  }
}

export async function renderMetrics() {
  const cutoff = Date.now() - ACTIVE_USER_WINDOW_MS;
  for (const [userId, lastSeen] of state.activeUsers) {
    if (lastSeen < cutoff) state.activeUsers.delete(userId);
  }
  state.activeUsersGauge.set(state.activeUsers.size);

  return {
    body: await state.registry.metrics(),
    contentType: state.registry.contentType,
  };
}
