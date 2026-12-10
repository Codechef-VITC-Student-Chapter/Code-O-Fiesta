'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AuthCard from '@/components/auth/AuthCard';
import LoadingState from '@/components/common/LoadingState';

const PASSWORD_MIN = 8;

export default function SignupPage() {
  const router = useRouter();
  const [signupsOpen, setSignupsOpen] = useState<boolean | null>(null);
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/signup', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { signupsOpen: false }))
      .then((data) => {
        if (!cancelled) setSignupsOpen(data?.signupsOpen === true);
      })
      .catch(() => {
        if (!cancelled) setSignupsOpen(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const update = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);

    if (form.password !== form.confirm) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, email: form.email, password: form.password }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (data.code === 'SIGNUPS_CLOSED') setSignupsOpen(false);
        setError(data.message || 'Sign-up failed. Please try again.');
        setLoading(false);
        return;
      }

      // The response already set the new session cookie.
      router.push('/team-setup');
    } catch {
      setError('Could not reach the server. Please try again.');
      setLoading(false);
    }
  };

  if (signupsOpen === null) {
    return <LoadingState message="Loading..." mode="full-page" />;
  }

  if (!signupsOpen) {
    return (
      <AuthCard
        label="Sign up"
        title="Sign-ups are closed"
        description="Accounts for this event are created by the organizers. Log in with the credentials that were emailed to you."
        footer={null}
      >
        <Link href="/login" className="hd-btn hd-btn-primary hd-btn-lg hd-btn-block mt-6">
          GO TO LOGIN
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      label="Sign up"
      title="Create your account"
      description="Next, you'll create a team or join your teammate's team."
      error={error}
      footer={
        <>
          Already have an account?{' '}
          <Link href="/login" className="font-bold underline underline-offset-4">
            Log in
          </Link>
        </>
      }
    >
      <form className="mt-6 flex flex-col gap-5" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="signup-name" className="hd-field-label">Full name</label>
          <input
            id="signup-name"
            className="hd-input"
            value={form.name}
            onChange={update('name')}
            required
            minLength={2}
            maxLength={80}
            disabled={loading}
            autoComplete="name"
          />
        </div>
        <div>
          <label htmlFor="signup-email" className="hd-field-label">Email</label>
          <input
            id="signup-email"
            type="email"
            className="hd-input"
            value={form.email}
            onChange={update('email')}
            required
            maxLength={254}
            placeholder="you@example.com"
            disabled={loading}
            autoComplete="email"
          />
        </div>
        <div>
          <label htmlFor="signup-password" className="hd-field-label">Password</label>
          <input
            id="signup-password"
            type="password"
            className="hd-input"
            value={form.password}
            onChange={update('password')}
            required
            minLength={PASSWORD_MIN}
            maxLength={128}
            disabled={loading}
            autoComplete="new-password"
          />
          <p className="mt-1 text-xs text-muted">At least {PASSWORD_MIN} characters.</p>
        </div>
        <div>
          <label htmlFor="signup-confirm" className="hd-field-label">Confirm password</label>
          <input
            id="signup-confirm"
            type="password"
            className="hd-input"
            value={form.confirm}
            onChange={update('confirm')}
            required
            minLength={PASSWORD_MIN}
            maxLength={128}
            disabled={loading}
            autoComplete="new-password"
          />
        </div>

        <button type="submit" disabled={loading} className="hd-btn hd-btn-primary hd-btn-lg hd-btn-block mt-2">
          {loading ? 'CREATING ACCOUNT...' : 'CREATE ACCOUNT'}
        </button>
      </form>
    </AuthCard>
  );
}
