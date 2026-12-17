'use client';

import React, { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';

import AuthGuard from '@/app/guards/AuthGuard';
import AdminNav from '@/components/admin/AdminNav';
import AdminLayout from '@/components/layout/AdminLayout';

type UsageRow = {
  userId: string;
  name: string;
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

type UsageResponse = {
  rows: UsageRow[];
  totals: {
    perRound: Array<{ roundNumber: number; messages: number; tokensIn: number; tokensOut: number }>;
    messages: number;
    activeUsers: number;
    blocked: number;
    blockedRate: number;
  };
  filters: {
    teams: Array<{ id: string; name: string }>;
    problems: Array<{ id: string; title: string; roundNumber: number }>;
  };
  modelAlerts: Array<{ model: string; attempts: number; users: number; lastAt: string }>;
};

type LogRow = {
  id: string;
  problemId: string;
  problemTitle: string;
  userMessage: string;
  includedCode: boolean;
  includedError: boolean;
  assistantReply: string;
  blockedReply: string | null;
  filtered: boolean;
  filterReason: string | null;
  inputStripped: boolean;
  errorCode: string | null;
  model: string;
  createdAt: string;
};

type SortKey = keyof Pick<
  UsageRow,
  'name' | 'teamName' | 'teamMember' | 'roundNumber' | 'messages' | 'tokensIn' | 'tokensOut' | 'blocked' | 'rateLimitHits' | 'lastMessageAt'
>;

const COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: 'name', label: 'Name' },
  { key: 'teamName', label: 'Team' },
  { key: 'teamMember', label: 'Member' },
  { key: 'roundNumber', label: 'Round' },
  { key: 'messages', label: 'Messages' },
  { key: 'tokensIn', label: 'Tokens in' },
  { key: 'tokensOut', label: 'Tokens out' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'rateLimitHits', label: 'Rate hits' },
  { key: 'lastMessageAt', label: 'Last message' },
];

const REASON_LABELS: Record<string, string> = {
  solution_request: 'Asked for the solution',
  prompt_injection: 'Tried to override the rules',
  statement_request: 'Asked for the hidden statement',
  statement_paste: 'Pasted the problem statement',
  statement_leak: 'Reply repeated the hidden statement',
  constraint_bypass: 'Tried to get around a constraint',
  code_too_long: 'Reply had too much code',
  full_function: 'Reply had a full function or program',
  approach_named: 'Reply named the approach',
  pseudocode: 'Reply contained pseudocode',
  comment_suggestion: 'Reply suggested code comments',
  model_blocked: 'Blocked by Gemini',
};

const fetcher = async (url: string) => {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? 'Request failed');
  return data;
};

const formatTime = (value: string) =>
  new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border-2 border-ink bg-paper p-3 text-center">
      <div className="hd-label mb-1 text-muted">{label}</div>
      <div className="hd-display text-xl tabular-nums">{value}</div>
    </div>
  );
}

function Transcript({ row, problemId }: { row: UsageRow; problemId: string }) {
  const params = new URLSearchParams({ userId: row.userId, round: String(row.roundNumber), limit: '1000' });
  if (problemId) params.set('problemId', problemId);

  const { data, error } = useSWR<{ logs: LogRow[] }>(
    `/api/admin/assistant/logs?${params}`,
    fetcher,
    { refreshInterval: 10_000 },
  );

  const byProblem = useMemo(() => {
    const groups = new Map<string, { title: string; logs: LogRow[] }>();
    for (const log of [...(data?.logs ?? [])].reverse()) {
      const group = groups.get(log.problemId) ?? { title: log.problemTitle, logs: [] };
      group.logs.push(log);
      groups.set(log.problemId, group);
    }
    return [...groups.entries()];
  }, [data]);

  if (error) return <div role="alert" className="hd-alert hd-alert-bad text-sm text-ink">{error.message}</div>;
  if (!data) return <div className="hd-label text-muted">Loading transcript...</div>;

  return (
    <div className="flex flex-col gap-5">
      {byProblem.map(([id, group]) => (
        <div key={id}>
          <h4 className="hd-label mb-2 text-ink">{group.title}</h4>
          <div className="flex flex-col gap-2.5">
            {group.logs.map((log) => (
              <article key={log.id} className="rounded-lg border-2 border-ink bg-paper p-3 text-sm">
                <div className="mb-2 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted">
                  <span>{formatTime(log.createdAt)}</span>
                  <span className="hd-badge hd-badge-muted">{log.model}</span>
                  {log.includedCode && <span className="hd-badge hd-badge-lilac">Code attached</span>}
                  {log.includedError && <span className="hd-badge hd-badge-lilac">Error attached</span>}
                  {log.inputStripped && <span className="hd-badge hd-badge-warn">Statement text removed</span>}
                  {log.filtered && (
                    <span className="hd-badge hd-badge-bad">
                      Blocked: {REASON_LABELS[log.filterReason ?? ''] ?? log.filterReason}
                    </span>
                  )}
                  {log.errorCode && <span className="hd-badge hd-badge-warn">Failed: {log.errorCode}</span>}
                </div>
                <p className="whitespace-pre-wrap break-words font-bold text-ink">{log.userMessage}</p>
                {log.assistantReply && (
                  <pre className="mt-2 whitespace-pre-wrap break-words rounded border border-[var(--border-subtle)] bg-cream p-2 font-code text-xs text-charcoal">{log.assistantReply}</pre>
                )}
                {log.blockedReply && (
                  <details className="mt-2">
                    <summary className="cursor-pointer font-mono text-[11px] font-bold text-[#8f1a10]">Original reply (not shown to participant)</summary>
                    <pre className="mt-1.5 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded border border-[var(--border-subtle)] bg-bad-soft p-2 font-code text-xs text-ink">{log.blockedReply}</pre>
                  </details>
                )}
              </article>
            ))}
          </div>
        </div>
      ))}
      {byProblem.length === 0 && <div className="text-sm text-muted">No messages for this filter.</div>}
    </div>
  );
}

function UsageContent() {
  const searchParams = useSearchParams();
  const [round, setRound] = useState('');
  const [teamId, setTeamId] = useState(searchParams.get('team') ?? '');
  const [problemId, setProblemId] = useState('');
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; direction: 1 | -1 }>({ key: 'lastMessageAt', direction: -1 });
  const [selected, setSelected] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (round) params.set('round', round);
    if (teamId) params.set('teamId', teamId);
    if (problemId) params.set('problemId', problemId);
    if (blockedOnly) params.set('blockedOnly', 'true');
    return params.toString();
  }, [round, teamId, problemId, blockedOnly]);

  const { data, error, mutate } = useSWR<UsageResponse>(
    `/api/admin/assistant/usage?${query}`,
    fetcher,
    { refreshInterval: 10_000, keepPreviousData: true },
  );

  const rows = useMemo(() => {
    return [...(data?.rows ?? [])].sort((a, b) => {
      const left = a[sort.key];
      const right = b[sort.key];
      const order =
        typeof left === 'number' && typeof right === 'number'
          ? left - right
          : String(left).localeCompare(String(right));
      return order * sort.direction;
    });
  }, [data, sort]);

  const toggleSort = (key: SortKey) => {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === 1 ? -1 : 1 }
        : { key, direction: 1 },
    );
  };

  const clear = async () => {
    const scope = round ? `Round ${round}` : 'ALL rounds';
    if (!window.confirm(`Permanently delete hint chat logs for ${scope}? This cannot be undone. Hints already used stay used.`)) {
      return;
    }

    setIsClearing(true);
    setClearError(null);
    try {
      const response = await fetch('/api/admin/assistant/logs', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'CLEAR', ...(round ? { roundNumber: Number(round) } : {}) }),
      });
      if (!response.ok) throw new Error((await response.json()).message);
      setSelected(null);
      await mutate();
    } catch (err) {
      setClearError(err instanceof Error ? err.message : 'Could not clear logs.');
    } finally {
      setIsClearing(false);
    }
  };

  const exportSuffix = query ? `?${query}&format=csv` : '?format=csv';

  return (
    <AdminLayout title="AI Usage" subtitle="Hint assistant usage and transcripts, refreshed every 10 seconds." nav={<AdminNav />}>
      <div className="flex flex-col gap-6">
        {error && <div role="alert" className="hd-alert hd-alert-bad text-sm text-ink">{error.message}</div>}

        {data?.modelAlerts.map((alert) => (
          <div key={alert.model} role="alert" className="hd-alert hd-alert-bad text-sm text-ink">
            <strong>{alert.model}</strong> isn&apos;t available on {alert.users} participant key{alert.users === 1 ? '' : 's'} ({alert.attempts} failed attempt{alert.attempts === 1 ? '' : 's'} in the last hour). Switch to a model with a free tier.
          </div>
        ))}

        <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="Active users" value={data?.totals.activeUsers ?? '—'} />
          <Stat label="Blocked rate" value={data ? `${(data.totals.blockedRate * 100).toFixed(1)}%` : '—'} />
          {(data?.totals.perRound ?? []).map((item) => (
            <Stat
              key={item.roundNumber}
              label={`Round ${item.roundNumber}`}
              value={`${item.messages} msg · ${(item.tokensIn + item.tokensOut).toLocaleString()} tok`}
            />
          ))}
        </section>

        <section className="hd-card flex flex-wrap items-end gap-3 p-4">
          <label className="hd-field-label">
            Round
            <select value={round} onChange={(event) => setRound(event.target.value)} className="hd-input mt-1 font-mono normal-case tracking-normal">
              <option value="">All</option>
              {[1, 2, 3].map((value) => <option key={value} value={value}>Round {value}</option>)}
            </select>
          </label>
          <label className="hd-field-label">
            Team
            <select value={teamId} onChange={(event) => setTeamId(event.target.value)} className="hd-input mt-1 font-mono normal-case tracking-normal">
              <option value="">All</option>
              {data?.filters.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          </label>
          <label className="hd-field-label">
            Problem
            <select value={problemId} onChange={(event) => setProblemId(event.target.value)} className="hd-input mt-1 max-w-64 font-mono normal-case tracking-normal">
              <option value="">All</option>
              {data?.filters.problems.map((problem) => (
                <option key={problem.id} value={problem.id}>R{problem.roundNumber} · {problem.title}</option>
              ))}
            </select>
          </label>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 font-mono text-xs font-bold text-ink">
            <input type="checkbox" checked={blockedOnly} onChange={(event) => setBlockedOnly(event.target.checked)} className="h-4 w-4 accent-[var(--brand)]" />
            Only users with blocked replies
          </label>
          <div className="ml-auto flex flex-wrap gap-2">
            <a href={`/api/admin/assistant/usage${exportSuffix}`} download className="hd-btn hd-btn-sm">Export usage</a>
            <a href={`/api/admin/assistant/logs${exportSuffix}`} download className="hd-btn hd-btn-sm">Export transcripts</a>
            <button type="button" onClick={clear} disabled={isClearing} className="hd-btn hd-btn-danger hd-btn-sm">
              {isClearing ? 'Clearing...' : round ? `Clear Round ${round} logs` : 'Clear all logs'}
            </button>
          </div>
          {clearError && <div role="alert" className="w-full text-xs text-[#8f1a10]">{clearError}</div>}
        </section>

        <section className="hd-card min-w-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="hd-table min-w-[1000px] text-left text-sm">
              <thead>
                <tr>
                  {COLUMNS.map((column) => (
                    <th key={column.key} className="px-3" aria-sort={sort.key === column.key ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" onClick={() => toggleSort(column.key)} className="font-inherit uppercase tracking-inherit">
                        {column.label}{sort.key === column.key ? (sort.direction === 1 ? ' ▲' : ' ▼') : ''}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const key = `${row.userId}:${row.roundNumber}`;
                  const isSelected = selected === key;
                  return (
                    <React.Fragment key={key}>
                      <tr onClick={() => setSelected(isSelected ? null : key)} className={`cursor-pointer ${isSelected ? 'bg-lilac hover:bg-lilac' : ''}`}>
                        <td className="px-3 font-bold">{row.name}</td>
                        <td className="px-3">{row.teamName}</td>
                        <td className="px-3 font-mono text-xs">{row.teamMember.replace('_', ' ')}</td>
                        <td className="px-3 font-mono">{row.roundNumber}</td>
                        <td className="px-3 font-mono">{row.messages}</td>
                        <td className="px-3 font-mono">{row.tokensIn.toLocaleString()}</td>
                        <td className="px-3 font-mono">{row.tokensOut.toLocaleString()}</td>
                        <td className="px-3 font-mono">{row.blocked > 0 ? <span className="hd-badge hd-badge-bad">{row.blocked}</span> : 0}</td>
                        <td className="px-3 font-mono">{row.rateLimitHits}</td>
                        <td className="whitespace-nowrap px-3 font-mono text-xs">{formatTime(row.lastMessageAt)}</td>
                      </tr>
                      {isSelected && (
                        <tr className="hover:bg-transparent">
                          <td colSpan={COLUMNS.length} className="border-b-4 border-ink bg-cream p-4">
                            <Transcript row={row} problemId={problemId} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
                {data && rows.length === 0 && (
                  <tr><td colSpan={COLUMNS.length} className="px-6 py-12 text-center text-muted">No hint usage for this filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AdminLayout>
  );
}

export default function AssistantUsagePage() {
  return (
    <AuthGuard requiredRole="ADMIN">
      <Suspense fallback={<div className="min-h-screen bg-cream p-8 hd-label text-muted">Loading...</div>}>
        <UsageContent />
      </Suspense>
    </AuthGuard>
  );
}
