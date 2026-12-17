'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import useSWR from 'swr';

import { ASSISTANT_LIMITS } from '@/config/assistant';

interface HintAssistantProps {
  problemId: string;
  roundNumber: 1 | 2 | 3;
  code: string;
  lastError: string | null;
  editorLocked: boolean;
  copyBlocked: boolean;
  onOpenChange?: (open: boolean) => void;
}

type AssistantStatus = {
  userId: string;
  enabled: boolean;
  level: 'off' | 'syntax' | 'nudge';
  roundActive: boolean;
  hasKey: boolean;
  keyValid: boolean;
  maxMessages: number | null;
  remaining: number | null;
  retryAfterSeconds: number;
};

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  filtered?: boolean;
};

const STORAGE_KEY = 'cof_hint_chat';
const FLOATING_POSITION = 'fixed bottom-[7.25rem] right-3 z-[60] shadow-hd lg:bottom-[4.75rem] lg:right-5';

const fetchStatus = async (url: string): Promise<AssistantStatus> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Unable to load assistant status');
  return response.json();
};

// Stored per user because teammates can share a browser in the relay round,
// and Member 1's chat may mention a statement Member 2 must not see.
function readStoredChat(userId: string, problemId: string): ChatMessage[] {
  try {
    const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    if (stored?.userId === userId && stored?.problemId === problemId) {
      return stored.messages as ChatMessage[];
    }
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be unavailable. The chat still works for this page view.
  }
  return [];
}

function writeStoredChat(userId: string, problemId: string, messages: ChatMessage[]) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, problemId, messages }));
  } catch {
    // See readStoredChat.
  }
}

function CodeBlock({
  children,
  copyBlocked,
}: {
  children: React.ReactNode;
  copyBlocked: boolean;
}) {
  const preRef = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (copyBlocked) return;
    try {
      await navigator.clipboard.writeText(preRef.current?.textContent ?? '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="relative my-2">
      <pre
        ref={preRef}
        className="overflow-x-auto rounded-[var(--radius-sm)] border-2 border-ink bg-cream p-3 pr-16 font-code text-[12px] leading-relaxed text-ink [&_code]:!border-0 [&_code]:!bg-transparent [&_code]:!p-0 [&_code]:!text-[inherit] [&_.hljs-built_in]:text-[#5b3fb8] [&_.hljs-comment]:italic [&_.hljs-comment]:text-muted [&_.hljs-keyword]:text-[#b8321f] [&_.hljs-number]:text-[#8a5a00] [&_.hljs-string]:text-[#0f5b31] [&_.hljs-title]:font-bold [&_.hljs-type]:text-[#5b3fb8]"
      >
        {children}
      </pre>
      <button
        type="button"
        onClick={copy}
        disabled={copyBlocked}
        title={copyBlocked ? 'Copying is disabled in this contest' : 'Copy code'}
        className="absolute right-1.5 top-1.5 rounded border-2 border-ink bg-paper px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink disabled:cursor-not-allowed disabled:opacity-40"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

// The panel has no maths renderer, and models still sometimes write LaTeX
// ($n$, \(n\), $$...$$). Turn it into inline code so it reads cleanly.
// Fenced blocks and existing inline code are left untouched.
function latexToCode(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      return part
        .replace(/\$\$([^$]+?)\$\$/g, (_, math: string) => `\`${cleanLatex(math)}\``)
        .replace(/\\\((.+?)\\\)/g, (_, math: string) => `\`${cleanLatex(math)}\``)
        .replace(/(^|[^\\$\w])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?![\w$])/g, (_, lead: string, math: string) =>
          `${lead}\`${cleanLatex(math)}\``,
        );
    })
    .join('');
}

function cleanLatex(math: string): string {
  return math
    .replace(/\\(?:le|leq)\b/g, '<=')
    .replace(/\\(?:ge|geq)\b/g, '>=')
    .replace(/\\(?:ne|neq)\b/g, '!=')
    .replace(/\\times\b/g, '*')
    .replace(/\\cdot\b/g, '*')
    .replace(/\\ldots\b|\\dots\b/g, '...')
    .replace(/\\(?:text|mathrm|mathit|mathbf)\{([^}]*)\}/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/\\/g, '')
    .replace(/`/g, "'")
    .trim();
}

function AssistantMarkdown({ text, copyBlocked }: { text: string; copyBlocked: boolean }) {
  return (
    <ReactMarkdown
      rehypePlugins={[rehypeHighlight]}
      // Model output is untrusted. An image URL could send data off-site, and
      // following a link would count as leaving the contest window.
      disallowedElements={['img']}
      components={{
        a: ({ children }) => <span>{children}</span>,
        pre: ({ children }) => <CodeBlock copyBlocked={copyBlocked}>{children}</CodeBlock>,
        code: ({ className, children }) => (
          <code className={`rounded border border-[var(--border-subtle)] bg-sand px-1 py-0.5 font-code text-[0.86em] text-ink ${className ?? ''}`}>
            {children}
          </code>
        ),
        p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
        ul: ({ children }) => <ul className="mb-2 list-disc pl-4">{children}</ul>,
        ol: ({ children }) => <ol className="mb-2 list-decimal pl-5">{children}</ol>,
      }}
    >
      {latexToCode(text)}
    </ReactMarkdown>
  );
}

function Toggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={`flex min-h-8 items-center gap-1.5 font-mono text-[11px] font-bold text-ink ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-[var(--brand)]"
      />
      {label}
    </label>
  );
}

// Keyed by user and problem in the parent, so switching problems resets it.
function HintDrawer({
  status,
  problemId,
  roundNumber,
  code,
  lastError,
  copyBlocked,
  visible,
  cooldownUntil,
  onCooldown,
  onClose,
  onSent,
}: {
  status: AssistantStatus;
  problemId: string;
  roundNumber: 1 | 2 | 3;
  code: string;
  lastError: string | null;
  copyBlocked: boolean;
  visible: boolean;
  cooldownUntil: number;
  onCooldown: (seconds: number) => void;
  onClose: () => void;
  onSent: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    readStoredChat(status.userId, problemId),
  );
  const [draft, setDraft] = useState('');
  const [includeCode, setIncludeCode] = useState(false);
  const [includeError, setIncludeError] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    writeStoredChat(status.userId, problemId, messages);
  }, [status.userId, problemId, messages]);

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const interval = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= cooldownUntil) clearInterval(interval);
    }, 250);
    return () => clearInterval(interval);
  }, [cooldownUntil]);

  useEffect(() => {
    if (!visible) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, isSending, visible]);

  useEffect(() => {
    if (visible) inputRef.current?.focus();
  }, [visible]);

  const cooldownLeft = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const isCoolingDown = cooldownLeft > 0;
  const outOfHints = status.remaining === 0;
  const canSend = Boolean(draft.trim()) && !isSending && !isCoolingDown && !outOfHints;

  const send = async () => {
    const text = draft.trim();
    if (!text || !canSend) return;

    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: 'user', text };
    setMessages((current) => [...current, userMessage]);
    setDraft('');
    setNotice(null);
    setIsSending(true);

    const restoreDraft = () => {
      setMessages((current) => current.filter((message) => message.id !== userMessage.id));
      setDraft(text);
    };

    try {
      const response = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problemId,
          roundNumber,
          message: text,
          includeCode,
          ...(includeCode ? { code } : {}),
          ...(includeError && lastError ? { lastError } : {}),
        }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        restoreDraft();
        setNotice(data.message ?? 'Assistant unavailable');
        if (data.retryAfterSeconds) {
          setNow(Date.now());
          onCooldown(data.retryAfterSeconds);
        }
        return;
      }

      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: data.reply,
          filtered: data.filtered,
        },
      ]);
    } catch {
      restoreDraft();
      setNotice('Assistant unavailable');
    } finally {
      setIsSending(false);
      onSent();
    }
  };

  return (
    <aside
      aria-label="Hint assistant"
      hidden={!visible}
      className={`fixed inset-y-0 right-0 z-[60] w-full max-w-[24rem] flex-col border-l-2 border-ink bg-paper text-ink shadow-hd-lg ${visible ? 'flex' : 'hidden'}`}
    >
      <header className="flex items-center justify-between gap-2 border-b-2 border-ink bg-sand px-3 py-2">
        <div className="min-w-0">
          <h2 className="font-display text-base leading-tight tracking-[-0.02em]">Hint assistant</h2>
          <p className="font-mono text-[10px] font-bold text-charcoal">
            {status.level === 'nudge' ? 'Syntax, errors and nudges' : 'Syntax and errors only'}
            {status.maxMessages !== null && ` · ${status.remaining}/${status.maxMessages} hints left`}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close hint assistant" className="hd-icon-btn h-9 w-9 shrink-0">
          <svg className="h-4 w-4" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>

      <p className="border-b border-[var(--border-subtle)] bg-lilac-soft px-3 py-1.5 text-[11px] leading-snug text-charcoal">
        Chats are logged and visible to organisers. Hints never affect your score.
      </p>

      <div
        ref={scrollRef}
        role="log"
        aria-live="polite"
        onCopy={(event) => { if (copyBlocked) event.preventDefault(); }}
        onCut={(event) => { if (copyBlocked) event.preventDefault(); }}
        className={`flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3 text-[13px] leading-relaxed ${copyBlocked ? 'select-none' : 'select-text'}`}
      >
        {messages.length === 0 && (
          <p className="m-auto max-w-[18rem] text-center text-xs text-muted">
            Ask about syntax or an error message, like “why does this say cannot find symbol?”
          </p>
        )}
        {messages.map((message) => (
          <div
            key={message.id}
            className={`max-w-[92%] break-words rounded-[var(--radius-sm)] border-2 border-ink px-2.5 py-2 ${
              message.role === 'user'
                ? 'ml-auto whitespace-pre-wrap bg-brand-soft'
                : message.filtered
                  ? 'bg-warn-soft'
                  : 'bg-cream'
            }`}
          >
            {message.role === 'user' ? message.text : <AssistantMarkdown text={message.text} copyBlocked={copyBlocked} />}
          </div>
        ))}
        {isSending && (
          <div role="status" className="font-mono text-[11px] font-bold text-muted">Thinking...</div>
        )}
      </div>

      <div className="border-t-2 border-ink bg-paper p-2.5">
        {notice && (
          <div role="alert" className="hd-alert hd-alert-warn mb-2 !px-2.5 !py-1.5 text-xs font-medium text-ink">
            {notice}
          </div>
        )}
        <div className="mb-1.5 flex flex-wrap gap-x-4">
          <Toggle label="Include my code" checked={includeCode} onChange={setIncludeCode} />
          <Toggle
            label="Include last error"
            checked={includeError && Boolean(lastError)}
            disabled={!lastError}
            onChange={setIncludeError}
          />
        </div>
        <textarea
          ref={inputRef}
          aria-label="Your question"
          rows={2}
          maxLength={ASSISTANT_LIMITS.maxMessageChars}
          value={draft}
          disabled={outOfHints}
          placeholder={outOfHints ? `You've used all ${status.maxMessages} hints for this round` : 'Ask about syntax or an error...'}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              send();
            }
          }}
          className="hd-input resize-none text-[13px]"
        />
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] text-muted tabular-nums">
            {isCoolingDown ? `Wait ${cooldownLeft}s before asking again` : `${draft.length}/${ASSISTANT_LIMITS.maxMessageChars}`}
          </span>
          <button type="button" onClick={send} disabled={!canSend} className="hd-btn hd-btn-primary hd-btn-sm">
            {isSending ? 'Sending...' : 'Send'}
          </button>
        </div>
      </div>
    </aside>
  );
}

export default function HintAssistant({
  problemId,
  roundNumber,
  code,
  lastError,
  editorLocked,
  copyBlocked,
  onOpenChange,
}: HintAssistantProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState(0);

  const startCooldown = (seconds: number) => {
    setCooldownUntil((current) => Math.max(current, Date.now() + seconds * 1000));
  };

  const { data: status, mutate } = useSWR(
    `/api/assistant/quota?round=${roundNumber}`,
    fetchStatus,
    {
      refreshInterval: 10_000,
      onSuccess: (data) => {
        if (data.retryAfterSeconds) startCooldown(data.retryAfterSeconds);
      },
    },
  );

  const canShow = Boolean(status?.enabled && status.roundActive && !editorLocked);
  const isReady = canShow && Boolean(status?.keyValid);
  const isOpen = open && isReady;

  useEffect(() => {
    onOpenChange?.(isOpen);
    return () => onOpenChange?.(false);
  }, [isOpen, onOpenChange]);

  if (!canShow || !status) return null;

  if (!status.keyValid) {
    return (
      <Link
        href={`/profile?from=${encodeURIComponent(pathname)}`}
        className={`hd-btn hd-btn-sm max-w-[calc(100vw-1.5rem)] ${FLOATING_POSITION}`}
      >
        {status.hasKey
          ? 'Your key was rejected — update it in Profile'
          : 'Add a Gemini key in Profile to use hints'}
      </Link>
    );
  }

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`hd-btn hd-btn-primary hd-btn-sm ${FLOATING_POSITION}`}
        >
          <svg className="h-4 w-4" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 10h8M8 14h5m-7 6 3.5-3H18a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3v3z" />
          </svg>
          Ask for a hint
        </button>
      )}
      <HintDrawer
        key={`${status.userId}:${problemId}`}
        status={status}
        problemId={problemId}
        roundNumber={roundNumber}
        code={code}
        lastError={lastError}
        copyBlocked={copyBlocked}
        visible={isOpen}
        cooldownUntil={cooldownUntil}
        onCooldown={startCooldown}
        onClose={() => setOpen(false)}
        onSent={() => { mutate(); }}
      />
    </>
  );
}
