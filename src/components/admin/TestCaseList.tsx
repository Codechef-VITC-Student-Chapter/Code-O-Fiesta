'use client';

import React, { useState } from 'react';

/** What running the solution on one case produced. */
export type CaseRun =
  | { state: 'running' }
  | { state: 'done'; ok: boolean; verdict: string; actual: string; error?: string; timeMs?: number }
  | { state: 'failed'; message: string };

type Item = { input: string };

const field = (item: object, key: string) => ((item as Record<string, unknown>)[key] as string | undefined) ?? '';

type Props<T extends Item> = {
  /** Used in labels, e.g. "hidden test case". */
  noun: string;
  items: T[];
  onChange: (items: T[]) => void;
  /** The field holding the expected output: "output" for examples, "expectedOutput" for tests. */
  outputKey: keyof T & string;
  outputLabel: string;
  note: { key: keyof T & string; label: string; placeholder?: string; required?: boolean; maxLength?: number };
  results: Map<object, CaseRun>;
  onRun: (item: T) => void;
  /** Called with the old item and the item whose expected output now equals what the solution printed. */
  onUseOutput: (oldItem: T, newItem: T) => void;
  /** Why Run is unavailable (no solution yet, a run in progress, ...), or null when it can run. */
  runBlocked: string | null;
  empty: string;
};

function trimEndLines(text: string) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n+$/, '');
}

const ICON_TRASH =
  'M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16';

/**
 * An editable, reorderable list of examples or test cases. Drag a card by its
 * handle (or use the arrow buttons) to change the order, and run the solution
 * on a single case with its Run button.
 */
export default function TestCaseList<T extends Item>({
  noun,
  items,
  onChange,
  outputKey,
  outputLabel,
  note,
  results,
  onRun,
  onUseOutput,
  runBlocked,
  empty,
}: Props<T>) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };

  const update = (idx: number, key: string, value: string) => {
    const next = [...items];
    next[idx] = { ...next[idx], [key]: value };
    onChange(next);
  };

  const remove = (idx: number) => onChange(items.filter((_, i) => i !== idx));

  const endDrag = () => {
    setDragFrom(null);
    setDropAt(null);
  };

  if (items.length === 0) return <p className="text-sm text-muted italic">{empty}</p>;

  return (
    <ol className="flex flex-col gap-3">
      {items.map((item, idx) => {
        const run = results.get(item);
        const border =
          run?.state === 'done'
            ? run.ok
              ? 'border-ok'
              : 'border-bad'
            : run?.state === 'failed'
              ? 'border-bad'
              : 'border-[var(--border-subtle)]';
        const showDropLine = dragFrom !== null && dropAt === idx && dragFrom !== idx;

        return (
          <li
            key={idx}
            onDragOver={(e) => {
              if (dragFrom === null) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dropAt !== idx) setDropAt(idx);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragFrom !== null) move(dragFrom, idx);
              endDrag();
            }}
            className={`p-3 bg-sand border-2 ${border} rounded-xl flex flex-col gap-3 transition-opacity ${
              dragFrom === idx ? 'opacity-40' : ''
            } ${showDropLine ? (dragFrom! < idx ? 'shadow-[0_4px_0_0_var(--brand)]' : 'shadow-[0_-4px_0_0_var(--brand)]') : ''}`}
          >
            {/* Toolbar: drag handle, number, reorder, run, delete */}
            <div className="flex flex-wrap items-center gap-2">
              <span
                draggable
                onDragStart={(e) => {
                  setDragFrom(idx);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(idx));
                  const card = (e.currentTarget as HTMLElement).closest('li');
                  if (card) e.dataTransfer.setDragImage(card, 20, 20);
                }}
                onDragEnd={endDrag}
                title="Drag to reorder"
                aria-hidden="true"
                className="cursor-grab active:cursor-grabbing select-none px-1 text-muted hover:text-ink font-mono leading-none"
              >
                ⠿
              </span>
              <span className="hd-label text-ink">#{idx + 1}</span>
              <button
                type="button"
                onClick={() => move(idx, idx - 1)}
                disabled={idx === 0}
                aria-label={`Move ${noun} ${idx + 1} up`}
                className="hd-icon-btn !w-7 !h-7 text-xs disabled:opacity-30"
              >
                ↑
              </button>
              <button
                type="button"
                onClick={() => move(idx, idx + 1)}
                disabled={idx === items.length - 1}
                aria-label={`Move ${noun} ${idx + 1} down`}
                className="hd-icon-btn !w-7 !h-7 text-xs disabled:opacity-30"
              >
                ↓
              </button>

              <span className="flex-1" />

              {run?.state === 'done' && (
                <span className={`hd-badge ${run.ok ? 'hd-badge-ok' : 'hd-badge-bad'}`}>
                  {run.ok ? 'PASS' : run.error ? run.verdict.replace(/_/g, ' ') : 'MISMATCH'}
                  {run.timeMs ? ` · ${Math.round(run.timeMs)} ms` : ''}
                </span>
              )}
              {run?.state === 'failed' && <span className="hd-badge hd-badge-bad">ERROR</span>}
              <button
                type="button"
                onClick={() => onRun(item)}
                disabled={runBlocked !== null || run?.state === 'running'}
                title={runBlocked ?? `Run the solution on ${noun} ${idx + 1}`}
                className="hd-btn hd-btn-ghost hd-btn-sm"
              >
                {run?.state === 'running' ? 'RUNNING…' : '▶ RUN'}
              </button>
              <button
                type="button"
                onClick={() => remove(idx)}
                aria-label={`Remove ${noun} ${idx + 1}`}
                className="hd-icon-btn hover:text-bad"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={ICON_TRASH} />
                </svg>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5 min-w-0">
                <label className="hd-label text-muted">Input</label>
                <textarea
                  value={item.input}
                  onChange={(e) => update(idx, 'input', e.target.value)}
                  rows={2}
                  required
                  className="hd-input min-h-0 px-2.5 py-2 text-sm font-mono"
                />
              </div>
              <div className="flex flex-col gap-1.5 min-w-0">
                <label className="hd-label text-muted">{outputLabel}</label>
                <textarea
                  value={field(item, outputKey)}
                  onChange={(e) => update(idx, outputKey, e.target.value)}
                  rows={2}
                  required
                  className="hd-input min-h-0 px-2.5 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="hd-label text-muted">{note.label}</label>
              <textarea
                value={field(item, note.key)}
                onChange={(e) => update(idx, note.key, e.target.value)}
                rows={1}
                required={note.required}
                maxLength={note.maxLength}
                placeholder={note.placeholder}
                className="hd-input min-h-0 px-2.5 py-2 text-sm"
              />
            </div>

            {run?.state === 'failed' && <p className="text-sm text-bad break-words">{run.message}</p>}

            {run?.state === 'done' && !run.ok && (
              <div className="flex flex-col gap-2">
                <div className="flex flex-col gap-1.5 min-w-0">
                  <p className="hd-label text-muted">{run.error ? `${run.verdict.replace(/_/g, ' ')} details` : 'Solution printed'}</p>
                  <pre className="bg-paper border border-[var(--border-subtle)] p-2 rounded text-xs font-mono overflow-x-auto max-h-40 whitespace-pre-wrap break-words">
                    {run.error ?? (run.actual === '' ? '(nothing)' : run.actual)}
                  </pre>
                </div>
                {!run.error && (
                  <button
                    type="button"
                    onClick={() => onUseOutput(item, { ...item, [outputKey]: trimEndLines(run.actual) })}
                    className="hd-btn hd-btn-ghost hd-btn-sm self-start"
                  >
                    USE THIS AS {outputLabel.toUpperCase()}
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
