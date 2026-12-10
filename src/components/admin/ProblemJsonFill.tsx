'use client';

import React, { useState } from 'react';
import {
  QUESTION_TOPICS,
  REFERENCE_LANGUAGES,
  buildMasterPrompt,
  type QuestionDifficulty,
  type QuestionTopic,
} from '@/config/question-import';

type TestCase = { input: string; expectedOutput: string; reason?: string };
type Example = { input: string; output: string; explanation: string };

/** The editable fields of a problem that a pasted JSON can fill. */
export type ProblemFields = {
  title: string;
  description: string;
  difficulty: string;
  roundNumber: number;
  topic: string;
  constraints: string;
  inputFormat: string;
  outputFormat: string;
  examples: Example[];
  visibleTestCases: TestCase[];
  hiddenTestCases: TestCase[];
  allowedLanguages: string[];
  round3Constraints: { recursionRequired: boolean; noLoops: boolean; maxLines: number | null };
  cpuTimeLimit: number;
  memoryLimit: number;
};

type ReferenceSolution = { language: string; code: string };

type PreviewRow = {
  status: 'ready' | 'duplicate' | 'invalid';
  errors: string[];
  problem?: ProblemFields & { referenceSolution?: ReferenceSolution };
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

type VerifyResult = { status: 'passed' | 'mismatch' | 'error' | 'skipped'; message: string; cases: VerifyCase[] };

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

const VERIFY_STYLE: Record<VerifyResult['status'], string> = {
  passed: 'hd-alert-ok',
  mismatch: 'hd-alert-bad',
  error: 'hd-alert-bad',
  skipped: 'hd-alert-warn',
};

/**
 * "Fill from JSON" inside the Create/Edit Problem dialog: copy a prompt for one
 * question, paste the AI's JSON to fill the form, then check the test cases
 * against the reference solution before saving.
 */
export default function ProblemJsonFill({
  current,
  isNew,
  onFill,
}: {
  current: ProblemFields;
  isNew: boolean;
  onFill: (fields: ProblemFields) => void;
}) {
  const [open, setOpen] = useState(isNew);
  const [theme, setTheme] = useState('');
  const [copied, setCopied] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'fill' | 'verify' | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'bad' | 'warn'; lines: string[] } | null>(null);
  // Filled from the JSON, or typed in, so any problem can be checked.
  const [reference, setReference] = useState<ReferenceSolution>({ language: 'python', code: '' });
  const [verify, setVerify] = useState<VerifyResult | null>(null);

  const topic = (current.topic in QUESTION_TOPICS ? current.topic : 'MIXED') as QuestionTopic | 'MIXED';

  const copyPrompt = async () => {
    const prompt = buildMasterPrompt({
      roundNumber: (current.roundNumber as 1 | 2 | 3) || 1,
      count: 1,
      topic,
      difficulty: current.difficulty as QuestionDifficulty,
      theme,
    });
    await navigator.clipboard.writeText(prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const fill = async () => {
    setBusy('fill');
    setNotice(null);
    setVerify(null);
    try {
      const { rows } = await postJson<{ rows: PreviewRow[] }>('/api/admin/problems/import/preview', { text });
      const row = rows[0];

      if (!row?.problem) {
        setNotice({ kind: 'bad', lines: row?.errors.length ? row.errors : ['Could not read a problem from this JSON.'] });
        return;
      }

      const { referenceSolution, ...fields } = row.problem;
      onFill({
        ...fields,
        round3Constraints: fields.round3Constraints ?? { recursionRequired: false, noLoops: false, maxLines: null },
      });
      if (referenceSolution) setReference(referenceSolution);

      const lines = ['Form filled. Review it, then click Save Problem.'];
      if (rows.length > 1) lines.push(`The JSON had ${rows.length} problems; only the first was used.`);
      if (row.status === 'duplicate' && isNew) lines.push('A problem with this title already exists in this round.');
      lines.push(
        referenceSolution
          ? 'Reference solution loaded into step 3. Click Check test cases before saving.'
          : 'No reference solution in the JSON. Add one in step 3 to check the test cases.',
      );
      setNotice({ kind: row.status === 'duplicate' && isNew ? 'warn' : 'ok', lines });
    } catch (err) {
      setNotice({ kind: 'bad', lines: [err instanceof Error ? err.message : 'Could not read the JSON'] });
    } finally {
      setBusy(null);
    }
  };

  // Checks what is in the form now, so manual edits are included.
  const check = async () => {
    if (!reference.code.trim()) return;
    setBusy('verify');
    setVerify(null);
    try {
      setVerify(await postJson<VerifyResult>('/api/admin/problems/import/verify', { problem: { ...current, referenceSolution: reference } }));
    } catch (err) {
      setVerify({ status: 'error', message: err instanceof Error ? err.message : 'Check failed', cases: [] });
    } finally {
      setBusy(null);
    }
  };

  const applyReferenceOutputs = () => {
    if (!verify) return;
    const pick = (kind: VerifyCase['kind'], n: number, fallback: string) =>
      verify.cases.find((c) => c.kind === kind && c.number === n)?.actual.replace(/\s+$/, '') ?? fallback;
    onFill({
      ...current,
      examples: current.examples.map((e, i) => ({ ...e, output: pick('example', i + 1, e.output) })),
      visibleTestCases: current.visibleTestCases.map((t, i) => ({ ...t, expectedOutput: pick('visible', i + 1, t.expectedOutput) })),
      hiddenTestCases: current.hiddenTestCases.map((t, i) => ({ ...t, expectedOutput: pick('hidden', i + 1, t.expectedOutput) })),
    });
    setVerify({ status: 'passed', message: 'Expected outputs replaced with the reference solution’s output.', cases: [] });
  };

  const wrong = verify?.cases.filter((c) => !c.ok) ?? [];

  return (
    <div className="border-2 border-ink rounded-xl bg-lilac-soft">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span>
          <span className="hd-h3 block">Fill from JSON (AI)</span>
          <span className="text-sm text-charcoal">Generate this question with an AI and paste it in, instead of typing every field.</span>
        </span>
        <span aria-hidden="true" className="font-mono text-lg">
          {open ? '−' : '+'}
        </span>
      </button>

      {open && (
        <div className="px-4 pb-4 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="text-sm text-charcoal">
              <strong>1.</strong> Set the round, topic and difficulty below, then copy the prompt into ChatGPT, Gemini or
              Claude. It writes one question for Round {current.roundNumber}, {current.topic}, {current.difficulty}.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                className="hd-input flex-1"
                value={theme}
                onChange={(e) => setTheme(e.target.value)}
                maxLength={500}
                placeholder="Idea or theme (optional), e.g. a question about train timetables"
                aria-label="Idea or theme for the question"
              />
              <button type="button" onClick={copyPrompt} className="hd-btn hd-btn-primary hd-btn-sm shrink-0">
                {copied ? 'COPIED' : 'COPY PROMPT'}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm text-charcoal">
              <strong>2.</strong> Paste the AI&apos;s JSON reply (use its copy button so nothing gets mangled).
            </p>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              placeholder='{ "format": "code-o-fiesta/questions@1", "problems": [ { "title": ... } ] }'
              aria-label="Question JSON"
              className="hd-input font-mono text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={fill} disabled={!text.trim() || busy !== null} className="hd-btn hd-btn-primary hd-btn-sm">
                {busy === 'fill' ? 'READING…' : 'FILL FORM'}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t-2 border-ink/20 pt-4">
            <p className="text-sm text-charcoal">
              <strong>3. Reference solution check.</strong> A correct solution is run on Judge0 against every example and
              test case in the form. Any expected output it disagrees with is shown below. Filled from the JSON, or paste
              your own.
            </p>
            <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
              <label className="flex items-center gap-2 text-sm">
                <span className="hd-field-label mb-0">Language</span>
                <select
                  className="hd-input w-auto"
                  value={reference.language}
                  onChange={(e) => setReference((r) => ({ ...r, language: e.target.value }))}
                >
                  {REFERENCE_LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <textarea
              value={reference.code}
              onChange={(e) => setReference((r) => ({ ...r, code: e.target.value }))}
              rows={6}
              spellCheck={false}
              placeholder={'n = int(input())\nprint(n * 2)'}
              aria-label="Reference solution code"
              className="hd-input font-mono text-xs"
            />
            <button
              type="button"
              onClick={check}
              disabled={!reference.code.trim() || busy !== null}
              className="hd-btn hd-btn-primary hd-btn-sm self-start"
            >
              {busy === 'verify' ? 'RUNNING ON JUDGE0…' : 'CHECK TEST CASES'}
            </button>
            <p className="text-xs text-muted">
              Python runs as 3.8 on Judge0. The reference solution is only used for this check and is not saved.
            </p>
          </div>

          {notice && (
            <div role="status" className={`hd-alert hd-alert-${notice.kind} flex-col !items-stretch gap-1`}>
              {notice.lines.map((line) => (
                <p key={line} className="text-sm break-words">
                  {line}
                </p>
              ))}
            </div>
          )}

          {verify && (
            <div role="status" className={`hd-alert ${VERIFY_STYLE[verify.status]} flex-col !items-stretch gap-2`}>
              <p className="text-sm font-bold">{verify.message}</p>
              {wrong.slice(0, 8).map((c) => (
                <div key={`${c.kind}-${c.number}`} className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs font-mono">
                  <div className="min-w-0">
                    <p className="hd-label text-muted">
                      {c.kind} {c.number} input
                    </p>
                    <pre className="bg-paper p-2 rounded overflow-x-auto max-h-24">{c.input}</pre>
                  </div>
                  <div className="min-w-0">
                    <p className="hd-label text-muted">Expected (in form)</p>
                    <pre className="bg-paper p-2 rounded overflow-x-auto max-h-24">{c.expected}</pre>
                  </div>
                  <div className="min-w-0">
                    <p className="hd-label text-muted">{c.error ? c.verdict : 'Reference prints'}</p>
                    <pre className="bg-paper p-2 rounded overflow-x-auto max-h-24">{c.error ?? c.actual}</pre>
                  </div>
                </div>
              ))}
              {verify.status === 'mismatch' && (
                <button type="button" onClick={applyReferenceOutputs} className="hd-btn hd-btn-ghost hd-btn-sm self-start">
                  USE REFERENCE OUTPUTS
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
