'use client';

import React, { useMemo, useState } from 'react';
import {
  QUESTION_TOPICS,
  buildMasterPrompt,
  type QuestionDifficulty,
  type QuestionTopic,
} from '@/config/question-import';

type Summary = {
  roundNumber: number;
  topic: string;
  difficulty: string;
  examples: number;
  visibleTests: number;
  hiddenTests: number;
  hasReference: boolean;
};

type Problem = {
  title: string;
  examples: { input: string; output: string; explanation: string }[];
  visibleTestCases: { input: string; expectedOutput: string }[];
  hiddenTestCases: { input: string; expectedOutput: string }[];
  [key: string]: unknown;
};

type PreviewRow = {
  index: number;
  title: string;
  status: 'ready' | 'duplicate' | 'invalid';
  errors: string[];
  problem?: Problem;
  summary?: Summary;
};

type VerifyCase = {
  kind: 'example' | 'visible' | 'hidden';
  number: number;
  input: string;
  expected: string;
  actual: string;
  ok: boolean;
  verdict: string;
  error?: string;
};

type VerifyResult = {
  status: 'passed' | 'mismatch' | 'error' | 'skipped' | 'running';
  message: string;
  cases: VerifyCase[];
};

type ImportResult = { index: number; title: string; ok: boolean; message?: string };

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || `Request failed (${res.status})`);
  return data as T;
}

function withReferenceOutputs(problem: Problem, verify: VerifyResult): Problem {
  const pick = (kind: VerifyCase['kind'], n: number, fallback: string) =>
    verify.cases.find((c) => c.kind === kind && c.number === n)?.actual.replace(/\s+$/, '') ?? fallback;
  return {
    ...problem,
    examples: problem.examples.map((e, i) => ({ ...e, output: pick('example', i + 1, e.output) })),
    visibleTestCases: problem.visibleTestCases.map((t, i) => ({ ...t, expectedOutput: pick('visible', i + 1, t.expectedOutput) })),
    hiddenTestCases: problem.hiddenTestCases.map((t, i) => ({ ...t, expectedOutput: pick('hidden', i + 1, t.expectedOutput) })),
  };
}

const VERIFY_BADGE: Record<VerifyResult['status'], { cls: string; label: string }> = {
  passed: { cls: 'hd-badge-ok', label: 'Tests verified' },
  mismatch: { cls: 'hd-badge-bad', label: 'Outputs differ' },
  error: { cls: 'hd-badge-bad', label: 'Solution failed' },
  skipped: { cls: 'hd-badge-warn', label: 'Not verified' },
  running: { cls: 'hd-badge-muted', label: 'Checking…' },
};

function PromptBuilder() {
  const [roundNumber, setRoundNumber] = useState<1 | 2 | 3>(1);
  const [topic, setTopic] = useState<QuestionTopic | 'MIXED'>('MIXED');
  const [difficulty, setDifficulty] = useState<QuestionDifficulty | 'MIXED'>('MIXED');
  const [count, setCount] = useState(5);
  const [theme, setTheme] = useState('');
  const [copied, setCopied] = useState(false);

  const prompt = useMemo(
    () => buildMasterPrompt({ roundNumber, topic, difficulty, count, theme }),
    [roundNumber, topic, difficulty, count, theme],
  );

  const copy = async () => {
    await navigator.clipboard.writeText(prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="hd-h3">1. Get questions from an AI</h3>
        <p className="mt-1 text-sm text-charcoal">
          Choose what you need, copy the prompt, and paste it into ChatGPT, Gemini or Claude. It replies with JSON to
          paste in step 2.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="hd-field-label mb-0">Round</span>
          <select className="hd-input" value={roundNumber} onChange={(e) => setRoundNumber(Number(e.target.value) as 1 | 2 | 3)}>
            <option value={1}>Round 1</option>
            <option value={2}>Round 2</option>
            <option value={3}>Round 3</option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="hd-field-label mb-0">Topic</span>
          <select className="hd-input" value={topic} onChange={(e) => setTopic(e.target.value as QuestionTopic | 'MIXED')}>
            <option value="MIXED">Mixed</option>
            {Object.keys(QUESTION_TOPICS).map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="hd-field-label mb-0">Difficulty</span>
          <select
            className="hd-input"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value as QuestionDifficulty | 'MIXED')}
          >
            <option value="MIXED">Mixed</option>
            <option value="EASY">EASY</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="HARD">HARD</option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="hd-field-label mb-0">How many</span>
          <input
            type="number"
            min={1}
            max={20}
            className="hd-input"
            value={count}
            onChange={(e) => setCount(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
          />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="hd-field-label mb-0">Theme or extra instructions (optional)</span>
        <input
          className="hd-input"
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
          maxLength={500}
          placeholder="e.g. Chennai-themed stories, avoid recursion-heavy tasks"
        />
      </label>

      <div className="relative">
        <textarea
          readOnly
          value={prompt}
          rows={10}
          aria-label="Master prompt"
          className="hd-input font-mono text-xs leading-relaxed"
        />
        <button type="button" onClick={copy} className="hd-btn hd-btn-primary hd-btn-sm absolute top-2 right-2">
          {copied ? 'COPIED' : 'COPY PROMPT'}
        </button>
      </div>
      <p className="text-xs text-muted">
        Ask for 5 to 10 problems at a time. Bigger batches make AI models cut corners on test cases.
      </p>
    </div>
  );
}

export default function QuestionImportPanel({ onImported }: { onImported: () => void }) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [verify, setVerify] = useState<Record<number, VerifyResult>>({});
  const [checking, setChecking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [activate, setActivate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ImportResult[] | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

  const readFile = async (file: File) => {
    setText(await file.text());
    setRows(null);
    setResults(null);
  };

  const check = async () => {
    setError(null);
    setResults(null);
    setRows(null);
    setVerify({});
    setChecking(true);

    try {
      const { rows: preview } = await postJson<{ rows: PreviewRow[] }>('/api/admin/problems/import/preview', { text });
      setRows(preview);

      // Run reference solutions one problem at a time.
      for (const row of preview) {
        if (row.status !== 'ready' || !row.problem) continue;
        setVerify((prev) => ({ ...prev, [row.index]: { status: 'running', message: 'Running the reference solution…', cases: [] } }));
        try {
          const result = await postJson<VerifyResult>('/api/admin/problems/import/verify', { problem: row.problem });
          setVerify((prev) => ({ ...prev, [row.index]: result }));
        } catch (err) {
          setVerify((prev) => ({
            ...prev,
            [row.index]: { status: 'error', message: err instanceof Error ? err.message : 'Check failed', cases: [] },
          }));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the JSON');
    } finally {
      setChecking(false);
    }
  };

  const applyReference = (row: PreviewRow) => {
    const result = verify[row.index];
    if (!row.problem || !result) return;
    const fixed = withReferenceOutputs(row.problem, result);
    setRows((prev) => prev?.map((r) => (r.index === row.index ? { ...r, problem: fixed } : r)) ?? null);
    setVerify((prev) => ({
      ...prev,
      [row.index]: {
        status: 'passed',
        message: 'Expected outputs replaced with the reference solution’s output.',
        cases: result.cases.map((c) => ({ ...c, expected: c.actual, ok: true })),
      },
    }));
  };

  const importable = (rows ?? []).filter((row) => {
    const v = verify[row.index];
    return row.status === 'ready' && row.problem && v && (v.status === 'passed' || v.status === 'skipped');
  });

  const doImport = async () => {
    if (importable.length === 0 || importing) return;
    setImporting(true);
    setError(null);
    try {
      const { results: outcome } = await postJson<{ results: ImportResult[] }>('/api/admin/problems/import', {
        activate,
        problems: importable.map((row) => ({ index: row.index, problem: row.problem })),
      });
      setResults(outcome);
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const blocked = (rows ?? []).filter((row) => row.status === 'ready' && ['mismatch', 'error'].includes(verify[row.index]?.status ?? ''));

  return (
    <section className="hd-card p-5 sm:p-6 flex flex-col gap-8">
      <PromptBuilder />

      <div className="flex flex-col gap-4 border-t-2 border-[var(--border-subtle)] pt-6">
        <div>
          <h3 className="hd-h3">2. Paste the JSON</h3>
          <p className="mt-1 text-sm text-charcoal">
            Paste the AI&apos;s reply (code fences are fine) or upload a .json file. Nothing is saved until you import.
            Each problem&apos;s reference solution is run on Judge0 to check every expected output.
          </p>
        </div>

        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setRows(null);
            setResults(null);
          }}
          rows={10}
          placeholder='{ "format": "code-o-fiesta/questions@1", "problems": [ ... ] }'
          aria-label="Questions JSON"
          className="hd-input font-mono text-xs"
        />

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={check} disabled={!text.trim() || checking} className="hd-btn hd-btn-primary">
            {checking ? 'CHECKING…' : 'CHECK QUESTIONS'}
          </button>
          <label className="hd-btn hd-btn-ghost cursor-pointer">
            UPLOAD .JSON
            <input
              type="file"
              accept=".json,application/json,.txt"
              className="sr-only"
              onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])}
            />
          </label>
        </div>

        {error && (
          <p role="alert" className="hd-alert hd-alert-bad">
            {error}
          </p>
        )}
      </div>

      {rows && (
        <div className="flex flex-col gap-4 border-t-2 border-[var(--border-subtle)] pt-6">
          <h3 className="hd-h3">3. Review and import</h3>

          <ul className="flex flex-col gap-3">
            {rows.map((row) => {
              const v = verify[row.index];
              const badge = row.status === 'ready' && v ? VERIFY_BADGE[v.status] : null;
              const wrongCases = v?.cases.filter((c) => !c.ok) ?? [];
              return (
                <li key={row.index} className="hd-card-flat p-4 flex flex-col gap-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-muted">#{row.index + 1}</span>
                    <span className="font-bold break-words">{row.title}</span>
                    {row.status === 'invalid' && <span className="hd-badge hd-badge-bad">Invalid</span>}
                    {row.status === 'duplicate' && <span className="hd-badge hd-badge-warn">Already exists</span>}
                    {badge && <span className={`hd-badge ${badge.cls}`}>{badge.label}</span>}
                  </div>

                  {row.summary && (
                    <p className="text-xs font-mono text-charcoal">
                      R{row.summary.roundNumber} · {row.summary.topic} · {row.summary.difficulty} · {row.summary.examples} examples ·{' '}
                      {row.summary.visibleTests} visible · {row.summary.hiddenTests} hidden tests
                    </p>
                  )}

                  {row.errors.length > 0 && (
                    <ul className="text-sm text-bad list-disc pl-5">
                      {row.errors.map((e) => (
                        <li key={e} className="break-words">
                          {e}
                        </li>
                      ))}
                    </ul>
                  )}

                  {v && v.status !== 'running' && <p className="text-sm text-charcoal">{v.message}</p>}

                  {wrongCases.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <button
                        type="button"
                        className="self-start text-sm font-bold underline underline-offset-4"
                        onClick={() => setExpanded(expanded === row.index ? null : row.index)}
                      >
                        {expanded === row.index ? 'Hide' : 'Show'} the {wrongCases.length} failing case
                        {wrongCases.length === 1 ? '' : 's'}
                      </button>
                      {expanded === row.index && (
                        <div className="flex flex-col gap-2 max-h-80 overflow-y-auto">
                          {wrongCases.slice(0, 10).map((c) => (
                            <div key={`${c.kind}-${c.number}`} className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs font-mono">
                              <div className="min-w-0">
                                <p className="hd-label text-muted">
                                  {c.kind} {c.number} input
                                </p>
                                <pre className="bg-sand p-2 rounded overflow-x-auto max-h-24">{c.input}</pre>
                              </div>
                              <div className="min-w-0">
                                <p className="hd-label text-muted">Expected (from AI)</p>
                                <pre className="bg-sand p-2 rounded overflow-x-auto max-h-24">{c.expected}</pre>
                              </div>
                              <div className="min-w-0">
                                <p className="hd-label text-muted">{c.error ? c.verdict : 'Reference prints'}</p>
                                <pre className="bg-sand p-2 rounded overflow-x-auto max-h-24">{c.error ?? c.actual}</pre>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      {v?.status === 'mismatch' && (
                        <button type="button" onClick={() => applyReference(row)} className="hd-btn hd-btn-ghost hd-btn-sm self-start">
                          USE REFERENCE OUTPUTS
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {blocked.length > 0 && (
            <p className="hd-alert hd-alert-warn">
              {blocked.length} problem{blocked.length === 1 ? ' is' : 's are'} held back because the test cases don&apos;t
              match the reference solution. Compare the outputs above. If the reference solution is right, choose
              &ldquo;Use reference outputs&rdquo;; otherwise fix the JSON and check again.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                checked={activate}
                onChange={(e) => setActivate(e.target.checked)}
                className="w-5 h-5 accent-[var(--brand)]"
              />
              Make them active straight away
            </label>
            <button
              type="button"
              onClick={doImport}
              disabled={importable.length === 0 || importing || checking}
              className="hd-btn hd-btn-primary"
            >
              {importing ? 'IMPORTING…' : `IMPORT ${importable.length} PROBLEM${importable.length === 1 ? '' : 'S'}`}
            </button>
          </div>
          {!activate && (
            <p className="text-xs text-muted">
              Imported problems start inactive. Review them below, then switch each one to Active.
            </p>
          )}

          {results && (
            <div role="status" className={`hd-alert ${results.every((r) => r.ok) ? 'hd-alert-ok' : 'hd-alert-warn'} flex-col !items-stretch gap-1`}>
              <p className="font-bold">
                Imported {results.filter((r) => r.ok).length} of {results.length}.
              </p>
              {results
                .filter((r) => !r.ok)
                .map((r) => (
                  <p key={r.index} className="text-sm break-words">
                    {r.title}: {r.message}
                  </p>
                ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
