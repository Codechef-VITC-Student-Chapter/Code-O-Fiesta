import { NextResponse } from 'next/server';
import { Types } from 'mongoose';

import connectDB from '@/lib/db';
import Submission from '@/models/Submission';
import Round from '@/models/Round';
import { getBatchSubmissions } from '@/lib/judge0';
import {
  decodeBundleRef,
  parseBundleResult,
  type BundleCaseStatus,
} from '@/app/api/_services/judge-bundle';
import { requireAuthentication } from '@/app/api/_lib/authorization';
import { recordVerdict } from '@/app/api/_lib/telemetry';
import { SubmissionVerdict, UserRole } from '@/constants/event';
import {
  computeRound3Result,
  persistRound3ProblemResult,
} from '@/app/api/_services/round3.service';
import { computeProportionalPoints } from '@/app/api/_services/scoring.service';

declare global {
  var submissionCache:
    | Map<
        string,
        {
          code: string;
          language: string;
          problemId: string;
          roundNumber?: number;
          tokens?: string[];
          astResult?: any;
          teamId?: string;
          userId?: string;
          roundId?: string;
          isFirstAttempt?: boolean;
        }
      >
    | undefined;
}

function mapJudge0StatusToIDEStatus(statusId: number): string {
  if (statusId <= 2) return 'processing';
  if (statusId === 3) return 'accepted';
  if (statusId === 4) return 'wrong_answer';
  if (statusId === 5) return 'time_limit_exceeded';
  if (statusId === 6) return 'compilation_error';
  if (statusId >= 7 && statusId <= 12) return 'runtime_error';
  return 'wrong_answer';
}

const BUNDLE_STATUS_TO_IDE: Partial<Record<BundleCaseStatus, string>> = {
  WRONG_ANSWER: 'wrong_answer',
  TIME_LIMIT_EXCEEDED: 'time_limit_exceeded',
  MEMORY_LIMIT_EXCEEDED: 'memory_limit_exceeded',
  RUNTIME_ERROR: 'runtime_error',
  COMPILATION_ERROR: 'compilation_error',
};

function mapToVerdictEnum(status: string): SubmissionVerdict {
  switch (status) {
    case 'accepted':
      return SubmissionVerdict.ACCEPTED;
    case 'wrong_answer':
      return SubmissionVerdict.WRONG_ANSWER;
    case 'time_limit_exceeded':
      return SubmissionVerdict.TIME_LIMIT;
    case 'memory_limit_exceeded':
      return SubmissionVerdict.MEMORY_LIMIT;
    case 'compilation_error':
      return SubmissionVerdict.COMPILATION_ERROR;
    case 'runtime_error':
      return SubmissionVerdict.RUNTIME_ERROR;
    default:
      return SubmissionVerdict.PENDING;
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ submissionId: string }> },
) {
  try {
    // ── Auth ──────────────────────────────────────────────────────────────
    const session = await requireAuthentication(request);
    const teamId = session.teamId;

    const { submissionId } = await params;

    let tokens: string[] = [];
    let dbSubmission: any = null;
    let isDb = false;
    let cachedMeta: any = undefined;

    await connectDB();

    // 1. Fetch from DB
    if (Types.ObjectId.isValid(submissionId)) {
      try {
        dbSubmission = await Submission.findById(submissionId);
        if (dbSubmission && dbSubmission.judge0?.token) {
          tokens = dbSubmission.judge0.token.split(',').filter(Boolean);
          isDb = true;
        }
      } catch (dbErr) {
        console.error('Failed to query submission from DB:', dbErr);
      }
    }

    // 2. Fallback to memory cache
    if (tokens.length === 0 && globalThis.submissionCache) {
      cachedMeta = globalThis.submissionCache.get(submissionId);
      if (cachedMeta?.tokens) {
        tokens = cachedMeta.tokens;
      }
    }

    if (tokens.length === 0) {
      return NextResponse.json(
        { error: 'Submission not found or has no tokens' },
        { status: 404 },
      );
    }

    // Ownership: a submission (verdict, failing output, scoring side effects)
    // is only visible to the team that made it. Respond 404 rather than 403
    // so submission ids can't be probed for existence.
    if (session.role !== UserRole.ADMIN) {
      const ownerTeamId = isDb
        ? dbSubmission?.teamId?.toString()
        : cachedMeta?.teamId;
      if (!teamId || !ownerTeamId || ownerTeamId !== teamId) {
        return NextResponse.json(
          { error: 'Submission not found or has no tokens' },
          { status: 404 },
        );
      }
    }

    // 3. Poll Judge0
    const processingResponse = NextResponse.json({
      id: submissionId,
      status: 'processing',
      testsPassed: 0,
      totalTests: 0,
      timeMs: 0,
      memoryKb: 0,
      pointsEarned: 0,
      constraintViolations: [],
    });

    let status = 'accepted';
    let testsPassed = 0;
    let totalTests = 0;
    let maxTimeMs = 0;
    let maxMemoryKb = 0;
    let compilerError: string | undefined;
    let failedTest: any = null;
    let judge0StatusId: number | undefined;

    const decodeBase64 = (str: string | null) =>
      str ? Buffer.from(str, 'base64').toString('utf-8') : '';

    const bundle = tokens.length === 1 ? decodeBundleRef(tokens[0]) : null;

    if (bundle) {
      // Compile-once job: one Judge0 job with a result line per test, which
      // stops at the first failing test. Tests after it count as not passed.
      const { submissions } = await getBatchSubmissions([bundle.token]);
      const outcome = parseBundleResult(submissions[0], bundle);
      if (!outcome.finished) return processingResponse;

      judge0StatusId = outcome.judge0StatusId;
      totalTests = bundle.total;
      for (const result of outcome.cases) {
        if (result.timeMs > maxTimeMs) maxTimeMs = result.timeMs;
        if (result.memoryKb > maxMemoryKb) maxMemoryKb = result.memoryKb;
      }
      testsPassed = outcome.cases.filter((c) => c.status === 'ACCEPTED' || c.status === 'EXECUTED').length;

      if (outcome.compileError !== undefined) {
        status = 'compilation_error';
        compilerError = outcome.compileError;
      } else {
        const failed = outcome.cases.find(
          (c) => c.status !== 'ACCEPTED' && c.status !== 'EXECUTED' && c.status !== 'SKIPPED',
        );
        if (failed) {
          status = BUNDLE_STATUS_TO_IDE[failed.status] ?? 'runtime_error';
          failedTest = {
            index: failed.index + 1,
            input: 'Hidden Test Case',
            expected: 'Expected Output',
            actual: failed.output || '(empty)',
          };
          if (status === 'runtime_error') {
            compilerError = failed.stderr || failed.detail || 'Runtime Error';
          } else if (status === 'memory_limit_exceeded' || status === 'time_limit_exceeded') {
            compilerError = failed.detail;
          }
        }
      }
    } else {
      // One Judge0 job per test (submissions made before compile-once).
      const { submissions } = await getBatchSubmissions(tokens);
      totalTests = submissions.length;
      judge0StatusId = submissions[0]?.status?.id;

      for (let i = 0; i < submissions.length; i++) {
        const sub = submissions[i];
        const subStatus = mapJudge0StatusToIDEStatus(sub.status.id);

        const timeMs = parseFloat(sub.time || '0') * 1000;
        const memKb = sub.memory || 0;
        if (timeMs > maxTimeMs) maxTimeMs = timeMs;
        if (memKb > maxMemoryKb) maxMemoryKb = memKb;

        if (subStatus === 'processing') return processingResponse;

        if (subStatus === 'accepted') {
          testsPassed++;
        } else if (status === 'accepted') {
          status = subStatus;
          if (subStatus === 'compilation_error') {
            compilerError =
              decodeBase64(sub.compile_output || sub.stderr || sub.message) || 'Compilation Error';
          } else if (subStatus === 'runtime_error') {
            compilerError = decodeBase64(sub.stderr || sub.message) || 'Runtime Error';
          } else if (subStatus === 'wrong_answer') {
            failedTest = {
              index: i + 1,
              input: 'Hidden Test Case',
              expected: 'Expected Output',
              actual: decodeBase64(sub.stdout) || '(empty)',
            };
          }
        }
      }
    }

    // 4. Update DB verdict
    if (isDb && dbSubmission && dbSubmission.verdict === SubmissionVerdict.PENDING) {
      dbSubmission.verdict = mapToVerdictEnum(status);
      dbSubmission.judge0 = {
        ...dbSubmission.judge0,
        statusId: judge0StatusId,
        status,
        executionTime: maxTimeMs,
        memory: maxMemoryKb,
        compileOutput: compilerError,
      };
      await dbSubmission.save();

      recordVerdict({
        submissionId,
        teamId: dbSubmission.teamId?.toString(),
        language: dbSubmission.language,
        verdict: status,
        testsPassed,
        totalTests,
        timeMs: maxTimeMs,
        memoryKb: maxMemoryKb,
      });
    }

    // 5. Round 3 constraint processing (only on ACCEPTED verdict)
    const roundNumber =
      dbSubmission?.roundNumber ?? cachedMeta?.roundNumber ?? null;

    // Resolve roundNumber from submission's roundId if not in cache
    let resolvedRoundNumber = roundNumber;
    if (!resolvedRoundNumber && isDb && dbSubmission?.roundId) {
      try {
        const round = await Round.findById(dbSubmission.roundId).select('roundNumber').lean();
        resolvedRoundNumber = (round as any)?.roundNumber ?? null;
      } catch (_) {}
    }

    // Every round awards testcase-proportional partial credit — passing some
    // (but not all) test cases is never worth zero points. `status` still
    // reflects the verdict (accepted / wrong_answer / etc.) for display, but
    // pointsEarned below is always derived from testsPassed / totalTests.
    const constraintViolations: { constraintId: string; message: string }[] = [];
    let pointsEarned = computeProportionalPoints(testsPassed, totalTests);

    const effectiveTeamId = teamId ?? cachedMeta?.teamId ?? (isDb ? dbSubmission?.teamId?.toString() : null);
    const effectiveRoundId = cachedMeta?.roundId ?? (isDb ? dbSubmission?.roundId?.toString() : null);
    const effectiveProblemId = cachedMeta?.problemId ?? (isDb ? dbSubmission?.problemId?.toString() : null);

    if (resolvedRoundNumber === 3) {
      // Get AST result and metadata
      const ast = isDb
        ? dbSubmission?.astAnalysis
        : cachedMeta?.astResult;

      const isFirstAttempt =
        cachedMeta?.isFirstAttempt ??
        (isDb ? dbSubmission?.submissionNumber <= 1 : true);

      // Get round config for bonus point values (base score is always
      // testsPassed x POINTS_PER_TEST_CASE, not admin-configurable)
      let ouroborosPoints = 30;
      let shortAndSweetPoints = 20;
      let oneShotWonderPoints = 40;
      let maxLines = 30;

      if (effectiveRoundId) {
        try {
          const round = await Round.findById(effectiveRoundId).lean() as any;
          ouroborosPoints = round?.configuration?.round3?.ouroborosPoints ?? 30;
          shortAndSweetPoints = round?.configuration?.round3?.shortAndSweetPoints ?? 20;
          oneShotWonderPoints = round?.configuration?.round3?.oneShotWonderPoints ?? 40;
          maxLines = round?.configuration?.round3?.maxLines ?? 30;
        } catch (_) {}
      }

      const result = computeRound3Result(
        testsPassed,
        totalTests,
        ast,
        isFirstAttempt,
        maxLines,
        ouroborosPoints,
        shortAndSweetPoints,
        oneShotWonderPoints,
      );

      pointsEarned = result.pointsEarned;
      constraintViolations.push(...result.constraintViolations);

      // Persist to TeamRound.round3 — this is the source of truth. It freezes
      // the "First Submit" bonus based on the team's literal first submission
      // and always recomputes Short & Sweet / Recursion from this submission,
      // so the response below must reflect what was actually persisted rather
      // than this submission's isolated (unfrozen) computation.
      if (effectiveTeamId && effectiveRoundId && effectiveProblemId) {
        try {
          const persisted = await persistRound3ProblemResult(
            new Types.ObjectId(effectiveTeamId),
            new Types.ObjectId(effectiveRoundId),
            effectiveProblemId,
            result,
            { ouroborosPoints, shortAndSweetPoints, oneShotWonderPoints },
          );

          if (persisted) {
            pointsEarned = persisted.pointsEarned;
            constraintViolations.length = 0;
            constraintViolations.push(...persisted.constraintViolations);
          }
        } catch (e) {
          console.error('Failed to persist round3 result:', e);
        }
      }
    } else if (resolvedRoundNumber === 1 || resolvedRoundNumber === 2) {
      pointsEarned = computeProportionalPoints(testsPassed, totalTests);

      if (effectiveTeamId && effectiveRoundId && effectiveProblemId) {
        try {
          const { persistRound1And2Result } = await import('../../_services/scoring.service');
          await persistRound1And2Result(
            new Types.ObjectId(effectiveTeamId),
            new Types.ObjectId(effectiveRoundId),
            effectiveProblemId,
            resolvedRoundNumber,
            testsPassed,
            totalTests,
          );
        } catch (e) {
          console.error('Failed to persist round 1/2 result:', e);
        }
      }
    }

    return NextResponse.json({
      id: submissionId,
      status,
      testsPassed,
      totalTests,
      timeMs: maxTimeMs,
      memoryKb: maxMemoryKb,
      pointsEarned,
      compilerError,
      failedTest,
      constraintViolations,
    });
  } catch (err: any) {
    console.error('Judge0 polling error:', err);
    const status = err?.status ?? 500;
    return NextResponse.json({ error: err.message }, { status });
  }
}
