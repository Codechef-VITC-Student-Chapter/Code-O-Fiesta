import { submitBatch, getBatchSubmissions, LANGUAGE_IDS, LANGUAGE_TIME_BONUS, Judge0Submission, Judge0Result } from '@/lib/judge0';
import { parseBundleResult, startBundle, type BundleCaseStatus } from './judge-bundle';

export type Verdict =
  | 'ACCEPTED'
  | 'WRONG_ANSWER'
  | 'TIME_LIMIT_EXCEEDED'
  | 'MEMORY_LIMIT_EXCEEDED'
  | 'COMPILATION_ERROR'
  | 'RUNTIME_ERROR'
  | 'SKIPPED'
  | 'PENDING'
  | 'EXECUTED';

export type TestCaseResult = {
  caseNumber: number;
  verdict: Verdict;
  input?: string;
  expectedOutput?: string;
  actualOutput?: string;
  stderr?: string;
  compileOutput?: string;
  executionTime?: number;
  memory?: number;
  matchesExpected?: boolean;
};

export type ExecutionMode = 'custom' | 'examples' | 'submit';

export interface ExecuteParams {
  sourceCode: string;
  language: string;
  testCases: { input: string; expectedOutput?: string }[];
  cpuTimeLimit?: number;
  memoryLimit?: number;
  mode: ExecutionMode;
}

export function normalizeOutput(output: string | null | undefined): string {
  if (!output) return '';
  // Split into lines, trim trailing whitespace from each line
  const lines = output.split(/\r?\n/).map(line => line.trimEnd());
  // Remove trailing empty lines
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.join('\n');
}

export function compareOutputs(actual: string | null | undefined, expected: string | null | undefined): boolean {
  return normalizeOutput(actual) === normalizeOutput(expected);
}

export function calculateVerdict(results: TestCaseResult[]): Verdict {
  if (results.length === 0) return 'PENDING';

  let hasWA = false;
  let hasTLE = false;
  let hasMLE = false;
  let hasRE = false;
  let hasPending = false;

  for (const res of results) {
    if (res.verdict === 'COMPILATION_ERROR') return 'COMPILATION_ERROR';
    if (res.verdict === 'TIME_LIMIT_EXCEEDED') hasTLE = true;
    else if (res.verdict === 'MEMORY_LIMIT_EXCEEDED') hasMLE = true;
    else if (res.verdict === 'RUNTIME_ERROR') hasRE = true;
    else if (res.verdict === 'WRONG_ANSWER') hasWA = true;
    else if (res.verdict === 'PENDING') hasPending = true;
  }

  if (hasTLE) return 'TIME_LIMIT_EXCEEDED';
  if (hasMLE) return 'MEMORY_LIMIT_EXCEEDED';
  if (hasRE) return 'RUNTIME_ERROR';
  if (hasPending) return 'PENDING';
  if (hasWA) return 'WRONG_ANSWER';
  
  return 'ACCEPTED';
}

function mapJudge0StatusToVerdict(statusId: number, matchesExpected: boolean, mode: ExecutionMode): Verdict {
  // 3: Accepted, 4: Wrong Answer, 5: Time Limit Exceeded, 6: Compilation Error, 7-12: Runtime Error
  if (statusId === 6) return 'COMPILATION_ERROR';
  if (statusId === 5) return 'TIME_LIMIT_EXCEEDED';
  if (statusId >= 7 && statusId <= 12) return 'RUNTIME_ERROR';
  
  if (statusId === 3) {
    if (mode === 'custom') return 'EXECUTED';
    return matchesExpected ? 'ACCEPTED' : 'WRONG_ANSWER';
  }
  
  if (statusId === 4) return 'WRONG_ANSWER'; // Judge0's own WA (if we let it check)
  
  return 'PENDING';
}

// Run waits at most this long for Judge0 before showing "pending".
const RUN_POLL_INTERVAL_MS = 200;
const RUN_MAX_POLLS = 100; // 20 s

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function bundleStatusToVerdict(status: BundleCaseStatus): Verdict {
  // A test without an expected output that ran cleanly counts as passed,
  // as it did when each test was its own Judge0 job.
  return status === 'EXECUTED' ? 'ACCEPTED' : status;
}

// Examples mode: compile once and run every example in one Judge0 job. All
// examples run (no stopping early), so the participant sees each output.
async function executeAsBundle(params: ExecuteParams): Promise<TestCaseResult[]> {
  const job = await startBundle({
    sourceCode: params.sourceCode,
    language: params.language,
    tests: params.testCases,
    cpuTimeLimit: params.cpuTimeLimit,
    memoryLimit: params.memoryLimit,
    stopOnFirstFailure: false,
    captureOutput: 'all',
  });

  for (let attempt = 0; attempt < RUN_MAX_POLLS; attempt++) {
    await sleep(RUN_POLL_INTERVAL_MS);
    const { submissions } = await getBatchSubmissions([job.token]);
    const outcome = parseBundleResult(submissions[0], job);
    if (!outcome.finished) continue;

    return outcome.cases.map((result) => {
      const tc = params.testCases[result.index];
      const verdict = bundleStatusToVerdict(result.status);
      return {
        caseNumber: result.index + 1,
        verdict,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        actualOutput: result.output ?? '',
        stderr: result.stderr || result.detail || '',
        compileOutput: outcome.compileError ?? '',
        executionTime: result.timeMs,
        memory: result.memoryKb,
        matchesExpected: verdict === 'ACCEPTED',
      };
    });
  }

  return params.testCases.map((tc, idx) => ({
    caseNumber: idx + 1,
    verdict: 'PENDING' as const,
    input: tc.input,
    expectedOutput: tc.expectedOutput,
    actualOutput: '',
    stderr: '',
    compileOutput: '',
    executionTime: 0,
    memory: 0,
    matchesExpected: false,
  }));
}

export async function executeTestCases(params: ExecuteParams): Promise<TestCaseResult[]> {
  const languageId = LANGUAGE_IDS[params.language];
  if (!languageId) throw new Error('Unsupported language');

  if (params.mode !== 'custom') {
    return executeAsBundle(params);
  }

  // Custom input: a single test, so a plain Judge0 job.

  const { submitCode } = await import('@/lib/judge0');
  const decodeBase64 = (str: string | null) => str ? Buffer.from(str, 'base64').toString('utf-8') : '';

  // Give languages with expensive startup (e.g. Java JVM) extra CPU budget
  const timeBonus = LANGUAGE_TIME_BONUS[params.language] ?? 0;
  const effectiveCpuLimit = (params.cpuTimeLimit || 2.0) + timeBonus;

  // One HTTP call to queue all test cases as a batch (avoids N separate HTTP requests).
  // Then poll every 200ms until all are in a terminal state (status.id >= 3).
  // This keeps the user's code standard (no while(t--) required) but optimizes the network layer.
  const submissions: Judge0Submission[] = params.testCases.map(tc => ({
    source_code: params.sourceCode,
    language_id: languageId,
    stdin: tc.input || '',
    expected_output: undefined,
    cpu_time_limit: effectiveCpuLimit,
    memory_limit: params.memoryLimit || 128000,
  }));

  const batchTokens = await submitBatch(submissions);
  const tokens = batchTokens.map(t => t.token);

  // Poll until every token reaches a terminal state.
  // Judge0 status IDs: 1=In Queue, 2=Processing, 3+=terminal (done/error)
  const POLL_INTERVAL_MS = RUN_POLL_INTERVAL_MS;
  const MAX_POLLS = RUN_MAX_POLLS;
  let finalResults: Judge0Result[] = [];

  for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
    const { submissions: polled } = await getBatchSubmissions(tokens);
    // Guard: treat missing status as still-pending (status.id < 3)
    const allDone = polled.every(r => (r.status?.id ?? 0) >= 3);
    if (allDone) {
      finalResults = polled;
      break;
    }
    if (attempt < MAX_POLLS - 1) {
      await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
    } else {
      finalResults = polled; // timeout — return whatever we have
    }
  }

  return finalResults.map((res, idx) => {
    const tc = params.testCases[idx];
    const stdout = decodeBase64(res.stdout);
    const stderr = decodeBase64(res.stderr);
    const compileOutput = decodeBase64(res.compile_output);

    let matchesExpected = true;
    if (params.mode !== 'custom' && tc.expectedOutput !== undefined) {
      matchesExpected = compareOutputs(stdout, tc.expectedOutput);
    }

    // Guard: if status is missing (malformed response), treat as PENDING
    const statusId = res.status?.id ?? 1;
    const verdict = mapJudge0StatusToVerdict(statusId, matchesExpected, params.mode);

    return {
      caseNumber: idx + 1,
      verdict,
      input: tc.input,
      expectedOutput: params.mode !== 'custom' ? tc.expectedOutput : undefined,
      actualOutput: stdout,
      stderr,
      compileOutput,
      executionTime: res.time ? parseFloat(res.time) * 1000 : 0,
      memory: res.memory || 0,
      matchesExpected,
    };
  });
}
