'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';

import { BULK_BATCH_SIZE, CSV_TEMPLATE, MAX_CSV_BYTES } from '@/config/registration';
import {
  registrationService,
  type BulkImportResult,
  type BulkPreview,
  type BulkPreviewRow,
  type RegisteredTeam,
  type TeamMemberSlot,
} from '@/services/registration';

type Phase = 'idle' | 'reading' | 'preview' | 'importing' | 'done';
type PendingMember = { teamId: string; teamMember: TeamMemberSlot; email: string };

const STATUS_BADGE: Record<BulkPreviewRow['status'], { label: string; className: string }> = {
  ready: { label: 'Ready', className: 'hd-badge-ok' },
  skipped: { label: 'Skipped', className: 'hd-badge-muted' },
  invalid: { label: 'Needs fixing', className: 'hd-badge-bad' },
};
const STATUS_ORDER: Record<BulkPreviewRow['status'], number> = { invalid: 0, ready: 1, skipped: 2 };
const SEND_CONCURRENCY = 3;
const MAX_CONSECUTIVE_SEND_FAILURES = 3;

// Report cells can hold text from a public form, so spreadsheet formulas are neutralised.
function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadCsv(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([`﻿${content}`], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

const isLocalUrl = (url: string) => /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(url);

export default function BulkRegistrationImport({
  teams,
  mailConfigured,
  onChanged,
}: {
  teams: RegisteredTeam[];
  mailConfigured: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<BulkPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<BulkImportResult[]>([]);
  const [stopNote, setStopNote] = useState<string | null>(null);
  const [localLinkConfirmed, setLocalLinkConfirmed] = useState(false);
  const [sendProgress, setSendProgress] = useState<{ done: number; total: number } | null>(null);
  const [sendNote, setSendNote] = useState<{ ok: boolean; text: string } | null>(null);
  const stopRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const isBusy = phase === 'importing' || sendProgress !== null;

  useEffect(() => {
    if (!isBusy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isBusy]);

  const pending = useMemo<PendingMember[]>(
    () =>
      teams.flatMap((team) =>
        team.members
          .filter((member) => member.emailStatus === 'FAILED' || member.emailStatus === 'NOT_CONFIGURED')
          .map((member) => ({ teamId: team.id, teamMember: member.teamMember, email: member.email })),
      ),
    [teams],
  );

  const sortedRows = useMemo(
    () =>
      [...(preview?.rows ?? [])].sort(
        (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.row - b.row,
      ),
    [preview],
  );

  const resultByRow = useMemo(() => new Map(results.map((result) => [result.row, result])), [results]);

  const summary = useMemo(() => {
    const members = results.flatMap((result) => result.team?.members ?? []);
    return {
      created: results.filter((result) => result.ok).length,
      failedRows: results.filter((result) => !result.ok).length,
      sent: members.filter((member) => member.emailStatus === 'SENT').length,
      notSent: members.filter((member) => member.emailStatus !== 'SENT').length,
    };
  }, [results]);

  const reset = () => {
    setPhase('idle');
    setPreview(null);
    setFileName('');
    setError(null);
    setResults([]);
    setStopNote(null);
    setLocalLinkConfirmed(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;

    reset();
    setFileName(file.name);

    if (file.size > MAX_CSV_BYTES) {
      setError('This file is larger than 1 MB. Split it into smaller files.');
      return;
    }

    setPhase('reading');
    try {
      setPreview(await registrationService.previewBulk(await file.text()));
      setPhase('preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read this file.');
      setPhase('idle');
    }
  };

  const startImport = async () => {
    if (!preview) return;

    const ready = preview.rows.filter((row) => row.status === 'ready');
    const collected: BulkImportResult[] = [];
    let note: string | null = null;

    stopRef.current = false;
    setStopNote(null);
    setResults([]);
    setPhase('importing');

    for (let index = 0; index < ready.length; index += BULK_BATCH_SIZE) {
      if (stopRef.current) {
        note = 'Import stopped. Upload the same file again to continue, and finished teams will be skipped.';
        break;
      }

      try {
        const { results: batch } = await registrationService.importBulk(
          ready.slice(index, index + BULK_BATCH_SIZE).map((row) => ({
            row: row.row,
            teamName: row.teamName,
            member1: row.member1,
            member2: row.member2,
          })),
        );
        collected.push(...batch);
        setResults([...collected]);

        // If mail is down, stop rather than creating hundreds of unreachable accounts.
        const attempted = batch
          .flatMap((result) => result.team?.members ?? [])
          .filter((member) => member.emailStatus !== 'NOT_CONFIGURED');
        if (attempted.length > 0 && attempted.every((member) => member.emailStatus === 'FAILED')) {
          note = `Stopped because emails are failing: ${attempted[0].emailError ?? 'unknown error'}. Fix the mail settings, send the pending emails, then upload the same file to continue.`;
          break;
        }
      } catch (err) {
        note = `Import stopped: ${err instanceof Error ? err.message : 'request failed'}. Upload the same file again to continue.`;
        break;
      }
    }

    setStopNote(note);
    setPhase('done');
    await onChanged();
  };

  const sendPending = async () => {
    const queue = [...pending];
    if (
      queue.length === 0 ||
      !window.confirm(
        `Email login details to ${queue.length} member${queue.length === 1 ? '' : 's'}? They haven't received a working password, so each gets a new one.`,
      )
    ) {
      return;
    }

    const total = queue.length;
    let done = 0;
    let failed = 0;
    let consecutiveFailures = 0;
    let halted = false;

    setSendNote(null);
    setSendProgress({ done: 0, total });

    const worker = async () => {
      while (queue.length > 0 && !halted) {
        const member = queue.shift()!;
        let delivered = false;
        try {
          const { members } = await registrationService.resend(member.teamId, member.teamMember);
          delivered = members.every((result) => result.emailStatus === 'SENT');
        } catch {
          delivered = false;
        }

        done += 1;
        if (delivered) {
          consecutiveFailures = 0;
        } else {
          failed += 1;
          consecutiveFailures += 1;
          if (consecutiveFailures >= MAX_CONSECUTIVE_SEND_FAILURES) halted = true;
        }
        setSendProgress({ done, total });
      }
    };

    await Promise.all(Array.from({ length: SEND_CONCURRENCY }, worker));

    setSendProgress(null);
    setSendNote(
      halted
        ? { ok: false, text: `Stopped after repeated failures (${done - failed} sent). Check the mail settings and try again.` }
        : failed > 0
          ? { ok: false, text: `${done - failed} sent, ${failed} failed. You can try the failed ones again.` }
          : { ok: true, text: `Login details emailed to ${done} member${done === 1 ? '' : 's'}.` },
    );
    await onChanged();
  };

  const downloadReport = () => {
    if (!preview) return;

    const header = ['Row', 'Team', 'Team code', 'Member 1 email', 'Member 1 delivery', 'Member 2 email', 'Member 2 delivery', 'Result', 'Details'];
    const lines = preview.rows.map((row) => {
      const result = resultByRow.get(row.row);
      const delivery = (slot: TeamMemberSlot) =>
        result?.team?.members.find((member) => member.teamMember === slot)?.emailStatus ?? '';
      const outcome = result
        ? result.ok ? 'Registered' : 'Failed'
        : row.status === 'ready'
          ? phase === 'done' ? 'Not processed' : 'Ready'
          : STATUS_BADGE[row.status].label;

      return [
        row.row,
        row.teamName,
        result?.team?.teamCode ?? '',
        row.member1.email,
        delivery('MEMBER_1'),
        row.member2.email,
        delivery('MEMBER_2'),
        outcome,
        result?.message ?? row.message ?? '',
      ].map(csvCell).join(',');
    });

    downloadCsv('registration-import-report.csv', [header.map(csvCell).join(','), ...lines].join('\r\n'));
  };

  const readyCount = preview?.counts.ready ?? 0;
  const linkIsLocal = Boolean(preview && isLocalUrl(preview.loginUrl));
  const needsLinkConfirmation = Boolean(preview?.mailConfigured && linkIsLocal);
  const processed = results.length;

  return (
    <section className="hd-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="hd-badge hd-badge-lilac">BULK IMPORT</span>
          <h2 className="hd-h3 mt-3">Import teams from a CSV</h2>
          <p className="mt-1 max-w-3xl text-sm text-charcoal">
            Each row is one team. You&apos;ll see a preview first, and nothing is created or emailed until you confirm.
          </p>
        </div>
        <button
          type="button"
          onClick={() => downloadCsv('registration-template.csv', `${CSV_TEMPLATE}\r\n`)}
          className="hd-btn hd-btn-sm"
        >
          Download template
        </button>
      </div>

      {pending.length > 0 && (
        <div role="status" className="hd-alert hd-alert-warn mt-4 flex-wrap justify-between gap-3 text-sm text-ink">
          <span>
            <strong>{pending.length} member{pending.length === 1 ? '' : 's'}</strong> haven&apos;t received their login details
            {mailConfigured ? '.' : '. Set up SMTP on the server to send them.'}
          </span>
          <button
            type="button"
            onClick={sendPending}
            disabled={!mailConfigured || isBusy}
            className="hd-btn hd-btn-primary hd-btn-sm"
          >
            {sendProgress ? `Sending ${sendProgress.done}/${sendProgress.total}...` : 'Send pending emails'}
          </button>
        </div>
      )}
      {sendNote && (
        <div role="status" className={`hd-alert ${sendNote.ok ? 'hd-alert-ok' : 'hd-alert-bad'} mt-3 text-sm text-ink`}>
          {sendNote.text}
        </div>
      )}

      {error && (
        <div role="alert" className="hd-alert hd-alert-bad mt-4 text-sm text-ink">
          <span>{fileName && <strong>{fileName}: </strong>}{error}</span>
        </div>
      )}

      {(phase === 'idle' || phase === 'reading') && (
        <label
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            handleFile(event.dataTransfer.files[0]);
          }}
          className="mt-4 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[var(--radius)] border-2 border-dashed border-ink bg-cream px-4 py-7 text-center hover:bg-sand"
        >
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            aria-label="Choose a CSV file"
            disabled={phase === 'reading'}
            onChange={(event) => handleFile(event.target.files?.[0])}
            className="sr-only"
          />
          <span className="font-mono text-sm font-bold text-ink">
            {phase === 'reading' ? 'Checking your file...' : 'Choose a CSV file or drop it here'}
          </span>
          <span className="text-xs text-muted">
            Columns: team_name, member1_name, member1_email, member2_name, member2_email. Max 1,000 teams.
          </span>
        </label>
      )}

      {preview && phase !== 'idle' && (
        <div className="mt-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-all font-mono text-xs font-bold text-ink">{fileName}</span>
            <span className="hd-badge hd-badge-ok">{preview.counts.ready} ready</span>
            {preview.counts.skipped > 0 && <span className="hd-badge hd-badge-muted">{preview.counts.skipped} skipped</span>}
            {preview.counts.invalid > 0 && <span className="hd-badge hd-badge-bad">{preview.counts.invalid} need fixing</span>}
          </div>

          {phase === 'preview' && !preview.mailConfigured && readyCount > 0 && (
            <div role="alert" className="hd-alert hd-alert-warn text-sm text-ink">
              Email isn&apos;t set up, so accounts will be created without sending anything. You can send the login details later from this page.
            </div>
          )}

          {phase === 'preview' && needsLinkConfirmation && readyCount > 0 && (
            <label className="hd-alert hd-alert-bad flex cursor-pointer items-start gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={localLinkConfirmed}
                onChange={(event) => setLocalLinkConfirmed(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand)]"
              />
              <span>
                The login link in these emails will be <strong className="break-all">{preview.loginUrl}</strong>, which won&apos;t work for participants. Set <code className="font-mono">APP_URL</code> before a real send, or tick this box if this is only a test.
              </span>
            </label>
          )}

          {phase === 'preview' && preview.mailConfigured && !linkIsLocal && readyCount > 0 && (
            <p className="text-xs text-charcoal">
              Emails will link to <strong className="break-all">{preview.loginUrl}</strong>.
            </p>
          )}

          {(phase === 'importing' || phase === 'done') && (
            <div>
              <div className="mb-1 flex justify-between font-mono text-xs font-bold text-ink">
                <span>{phase === 'importing' ? 'Importing...' : 'Finished'}</span>
                <span className="tabular-nums">{processed}/{readyCount} teams</span>
              </div>
              <div
                role="progressbar"
                aria-label="Import progress"
                aria-valuemin={0}
                aria-valuemax={readyCount}
                aria-valuenow={processed}
                className="h-3 overflow-hidden rounded-full border-2 border-ink bg-sand"
              >
                <div className="h-full bg-brand transition-[width]" style={{ width: `${readyCount ? (processed / readyCount) * 100 : 0}%` }} />
              </div>
            </div>
          )}

          {phase === 'done' && (
            <div role="status" className={`hd-alert ${stopNote || summary.failedRows || summary.notSent ? 'hd-alert-warn' : 'hd-alert-ok'} flex-col !items-start gap-1 text-sm text-ink`}>
              <span>
                <strong>{summary.created} team{summary.created === 1 ? '' : 's'} registered.</strong>{' '}
                {summary.sent} email{summary.sent === 1 ? '' : 's'} sent
                {summary.notSent > 0 ? `, ${summary.notSent} not delivered` : ''}
                {summary.failedRows > 0 ? `, ${summary.failedRows} row${summary.failedRows === 1 ? '' : 's'} failed` : ''}.
              </span>
              {stopNote && <span>{stopNote}</span>}
            </div>
          )}

          <div className="max-h-80 overflow-auto rounded-[var(--radius-sm)] border-2 border-ink">
            <table className="hd-table min-w-[52rem] text-left text-sm">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className="px-3">Row</th>
                  <th className="px-3">Team</th>
                  <th className="px-3">Member 1</th>
                  <th className="px-3">Member 2</th>
                  <th className="px-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row) => {
                  const result = resultByRow.get(row.row);
                  const members = result?.team?.members ?? [];
                  const delivered = members.length > 0 && members.every((member) => member.emailStatus === 'SENT');
                  return (
                    <tr key={row.row}>
                      <td className="px-3 align-top font-mono text-xs">{row.row}</td>
                      <td className="px-3 align-top font-bold">{row.teamName || '—'}</td>
                      <td className="px-3 align-top">
                        <div>{row.member1.name || '—'}</div>
                        <div className="break-all text-xs text-muted">{row.member1.email || '—'}</div>
                      </td>
                      <td className="px-3 align-top">
                        <div>{row.member2.name || '—'}</div>
                        <div className="break-all text-xs text-muted">{row.member2.email || '—'}</div>
                      </td>
                      <td className="px-3 align-top">
                        {result ? (
                          result.ok ? (
                            <span className={`hd-badge ${delivered ? 'hd-badge-ok' : 'hd-badge-warn'}`}>
                              {delivered ? 'Emailed' : 'Registered, not emailed'}
                            </span>
                          ) : (
                            <span className="hd-badge hd-badge-bad">Failed</span>
                          )
                        ) : (
                          <span className={`hd-badge ${STATUS_BADGE[row.status].className}`}>{STATUS_BADGE[row.status].label}</span>
                        )}
                        {(result?.message ?? row.message) && (
                          <div className="mt-1 max-w-64 break-words text-xs text-charcoal">{result?.message ?? row.message}</div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {phase === 'preview' && (
              <button
                type="button"
                onClick={startImport}
                disabled={readyCount === 0 || (needsLinkConfirmation && !localLinkConfirmed)}
                className="hd-btn hd-btn-primary hd-btn-sm"
              >
                {preview.mailConfigured
                  ? `Import ${readyCount} team${readyCount === 1 ? '' : 's'} & email credentials`
                  : `Import ${readyCount} team${readyCount === 1 ? '' : 's'} without emailing`}
              </button>
            )}
            {phase === 'importing' && (
              <button type="button" onClick={() => { stopRef.current = true; }} className="hd-btn hd-btn-sm">
                Stop after this batch
              </button>
            )}
            {phase !== 'importing' && (
              <button type="button" onClick={reset} className="hd-btn hd-btn-sm">
                {phase === 'done' ? 'Import another file' : 'Choose another file'}
              </button>
            )}
            <button type="button" onClick={downloadReport} disabled={phase === 'importing'} className="hd-btn hd-btn-sm">
              Download report
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
