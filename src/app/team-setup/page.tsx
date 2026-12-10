'use client';

import React, { useState } from 'react';
import AuthCard from '@/components/auth/AuthCard';
import { useRouter } from 'next/navigation';
import useAuth from '@/hooks/useAuth';

type Mode = 'create' | 'join';

const TEAM_PASSWORD_MIN = 6;

const COPY: Record<Mode, { title: string; description: string; submit: string; busy: string }> = {
  create: {
    title: 'Create a team',
    description:
      'You become Member 1. Pick a team password and share it, along with the team name, with your teammate so they can join.',
    submit: 'CREATE TEAM',
    busy: 'CREATING TEAM...',
  },
  join: {
    title: 'Join a team',
    description: 'Enter the team name and team password your teammate chose. You become Member 2.',
    submit: 'JOIN TEAM',
    busy: 'JOINING TEAM...',
  },
};

export default function TeamSetupPage() {
  const router = useRouter();
  const { user, logout, refresh } = useAuth();
  const [mode, setMode] = useState<Mode>('create');
  const [teamName, setTeamName] = useState('');
  const [teamPassword, setTeamPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const copy = COPY[mode];

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setLoading(true);

    try {
      const res = await fetch(`/api/team/${mode}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamName, teamPassword }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401 && data.code !== 'BAD_TEAM_CREDENTIALS') {
        router.push('/login');
        return;
      }

      if (data.code === 'EMAIL_NOT_VERIFIED') {
        // Shows the "verify your email" screen.
        await refresh();
        setLoading(false);
        return;
      }

      if (!res.ok && data.code !== 'ALREADY_ON_TEAM') {
        setError(data.message || 'Something went wrong. Please try again.');
        setLoading(false);
        return;
      }

      // The response already set the reissued session cookie (now with a team).
      router.push('/dashboard');
    } catch {
      setError('Could not reach the server. Please try again.');
      setLoading(false);
    }
  };

  if (user && user.emailVerified === false) {
    return <VerifyEmailPending email={user.email} onVerified={refresh} onLogout={logout} />;
  }

  return (
    <AuthCard
      label="Team setup"
      title={copy.title}
      description={
        <>
          {user?.name && (
            <p className="mb-1">
              Signed in as <strong>{user.name}</strong>.
            </p>
          )}
          <p>{copy.description}</p>
        </>
      }
      error={error}
      footer={
        <button type="button" onClick={logout} className="font-bold underline underline-offset-4">
          Log out
        </button>
      }
    >
      <div role="tablist" aria-label="Team setup" className="mt-6 grid grid-cols-2 gap-2">
        {(['create', 'join'] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            onClick={() => switchMode(value)}
            disabled={loading}
            className={`hd-btn hd-btn-sm ${mode === value ? 'hd-btn-primary' : 'hd-btn-ghost'}`}
          >
            {value === 'create' ? 'Create team' : 'Join team'}
          </button>
        ))}
      </div>

      <form className="mt-6 flex flex-col gap-5" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="team-name" className="hd-field-label">Team name</label>
          <input
            id="team-name"
            className="hd-input"
            value={teamName}
            onChange={(e) => setTeamName(e.target.value)}
            required
            minLength={2}
            maxLength={60}
            placeholder="e.g. Byte Benders"
            disabled={loading}
            autoComplete="off"
          />
        </div>
        <div>
          <label htmlFor="team-password" className="hd-field-label">Team password</label>
          <input
            id="team-password"
            type="password"
            className="hd-input"
            value={teamPassword}
            onChange={(e) => setTeamPassword(e.target.value)}
            required
            minLength={TEAM_PASSWORD_MIN}
            maxLength={128}
            disabled={loading}
            autoComplete={mode === 'create' ? 'new-password' : 'off'}
          />
          <p className="mt-1 text-xs text-muted">
            {mode === 'create'
              ? `At least ${TEAM_PASSWORD_MIN} characters. This is not your account password.`
              : 'Ask your teammate for it.'}
          </p>
        </div>

        <button type="submit" disabled={loading} className="hd-btn hd-btn-primary hd-btn-lg hd-btn-block mt-2">
          {loading ? copy.busy : copy.submit}
        </button>
      </form>
    </AuthCard>
  );
}

function VerifyEmailPending({
  email,
  onVerified,
  onLogout,
}: {
  email: string;
  onVerified: () => Promise<void>;
  onLogout: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  const resend = async () => {
    if (sending) return;
    setSending(true);
    setNotice(null);
    try {
      const res = await fetch('/api/auth/verify-email/resend', { method: 'POST', credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (data.code === 'ALREADY_VERIFIED') {
        await onVerified();
        return;
      }
      setNotice(
        res.ok && data.emailSent
          ? { kind: 'ok', text: 'A new link is on its way. Check your inbox and spam folder.' }
          : { kind: 'bad', text: data.message || data.emailError || 'The email could not be sent. Try again shortly.' },
      );
    } catch {
      setNotice({ kind: 'bad', text: 'Could not reach the server. Please try again.' });
    } finally {
      setSending(false);
    }
  };

  const checkAgain = async () => {
    setChecking(true);
    await onVerified();
    setChecking(false);
    setNotice({ kind: 'bad', text: "Not verified yet. Click the link in the email first." });
  };

  return (
    <AuthCard
      label="Team setup"
      title="Verify your email"
      description={
        <p>
          We sent a link to <strong className="break-all">{email}</strong>. Click it to confirm your address, then
          come back here to create or join a team. The link expires in 24 hours.
        </p>
      }
      footer={
        <>
          Wrong email? Log out and sign up again with the right one.{' '}
          <button type="button" onClick={onLogout} className="font-bold underline underline-offset-4">
            Log out
          </button>
        </>
      }
    >
      {notice && (
        <p role="status" className={`hd-alert ${notice.kind === 'ok' ? 'hd-alert-ok' : 'hd-alert-bad'} mt-6`}>
          {notice.text}
        </p>
      )}

      <div className="mt-6 flex flex-col gap-3">
        <button type="button" onClick={checkAgain} disabled={checking} className="hd-btn hd-btn-primary hd-btn-lg hd-btn-block">
          {checking ? 'CHECKING...' : "I'VE CLICKED THE LINK"}
        </button>
        <button type="button" onClick={resend} disabled={sending} className="hd-btn hd-btn-ghost hd-btn-block">
          {sending ? 'SENDING...' : 'RESEND EMAIL'}
        </button>
      </div>
    </AuthCard>
  );
}
