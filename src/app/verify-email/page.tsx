'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import AuthCard from '@/components/auth/AuthCard';

type State =
  | { kind: 'verifying' }
  | { kind: 'verified'; email: string }
  | { kind: 'failed'; message: string };

export default function VerifyEmailPage() {
  const [state, setState] = useState<State>({ kind: 'verifying' });
  const started = useRef(false);

  useEffect(() => {
    // The token is single-use, so don't send it twice (React dev mode runs
    // effects twice).
    if (started.current) return;
    started.current = true;

    const token = new URLSearchParams(window.location.search).get('token') ?? '';

    fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setState({ kind: 'verified', email: data.email ?? '' });
        } else {
          setState({ kind: 'failed', message: data.message || 'This verification link is invalid or has expired.' });
        }
      })
      .catch(() => setState({ kind: 'failed', message: 'Could not reach the server. Reload the page to try again.' }));
  }, []);

  if (state.kind === 'verifying') {
    return (
      <AuthCard label="Email verification" title="Verifying your email…" description="This only takes a moment.">
        <span className="sr-only" role="status">
          Verifying
        </span>
      </AuthCard>
    );
  }

  if (state.kind === 'verified') {
    return (
      <AuthCard
        label="Email verification"
        title="Email verified"
        description={
          <>
            {state.email ? <strong className="break-all">{state.email}</strong> : 'Your email'} is confirmed. You can
            now create or join a team.
          </>
        }
      >
        <Link href="/team-setup" className="hd-btn hd-btn-primary hd-btn-lg hd-btn-block mt-6">
          CONTINUE TO TEAM SETUP
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      label="Email verification"
      title="Link didn't work"
      description="Log in to get a new verification email. Only the most recent link works."
      error={state.message}
    >
      <Link href="/login" className="hd-btn hd-btn-primary hd-btn-lg hd-btn-block mt-6">
        GO TO LOGIN
      </Link>
    </AuthCard>
  );
}
