'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import AuthGuard from '@/app/guards/AuthGuard';
import LoadingState from '@/components/common/LoadingState';
import ParticipantLayout from '@/components/layout/ParticipantLayout';
import useAuth from '@/hooks/useAuth';
import { useTeamResults } from '@/hooks/useTeamResults';
import { apiCall } from '@/lib/api';

type KeyStatus = {
  hasKey: boolean;
  last4: string | null;
  validatedAt: string | null;
};

const IDE_PATH = /^\/round-[123]\/problem\/[a-zA-Z0-9]+$/;

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="hd-label text-muted">{label}</div>
      <div className="mt-1 break-words font-mono text-sm font-bold text-ink">{value}</div>
    </div>
  );
}

function ProfileContent() {
  const { user } = useAuth();
  const { results } = useTeamResults();
  const searchParams = useSearchParams();
  const from = searchParams.get('from');
  const returnTo = from && IDE_PATH.test(from) ? from : null;

  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isConfirmingRemove, setIsConfirmingRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([apiCall('/api/profile/ai-key'), apiCall('/api/assistant/quota')])
      .then(([key, assistant]) => {
        setKeyStatus(key);
        setModel(assistant.model);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Could not load your key status.');
      });
  }, []);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!apiKey.trim() || isSaving) return;

    setIsSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const saved: KeyStatus = await apiCall('/api/profile/ai-key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey }),
      });
      setKeyStatus(saved);
      setApiKey('');
      setSuccess(`Key saved ••••${saved.last4}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this key.');
    } finally {
      setIsSaving(false);
    }
  };

  const remove = async () => {
    setIsSaving(true);
    setError(null);
    setSuccess(null);

    try {
      setKeyStatus(await apiCall('/api/profile/ai-key', { method: 'DELETE' }));
      setSuccess('Key removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove this key.');
    } finally {
      setIsSaving(false);
      setIsConfirmingRemove(false);
    }
  };

  const isRejected = Boolean(keyStatus?.hasKey && !keyStatus.validatedAt);

  return (
    <ParticipantLayout>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="hd-h2 text-ink">Profile</h1>
          {returnTo && (
            <Link href={returnTo} className="hd-btn hd-btn-sm">
              Back to the IDE
            </Link>
          )}
        </div>

        <section className="hd-card p-5 sm:p-6">
          <h2 className="hd-h3 mb-4 text-ink">Your details</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <ReadOnlyField label="Name" value={user?.name ?? '—'} />
            <ReadOnlyField label="Email" value={user?.email ?? '—'} />
            <ReadOnlyField label="Team" value={results?.teamName ?? '—'} />
            <ReadOnlyField label="Member slot" value={user?.teamMember?.replace('_', ' ') ?? '—'} />
          </div>
        </section>

        <section className="hd-card p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="hd-h3 text-ink">Gemini API key</h2>
            {keyStatus?.hasKey && (
              <span className={`hd-badge ${isRejected ? 'hd-badge-bad' : 'hd-badge-ok'}`}>
                {isRejected ? 'Rejected' : 'Saved'} ••••{keyStatus.last4}
              </span>
            )}
          </div>

          {isRejected && (
            <div role="alert" className="hd-alert hd-alert-bad mb-4 text-sm text-ink">
              Your key was rejected. Paste a working key to keep using hints.
            </div>
          )}

          <form onSubmit={save} className="flex flex-col gap-3">
            <label className="hd-field-label">
              {keyStatus?.hasKey ? 'Replace your key' : 'Paste your key'}
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="AIza..."
                disabled={isSaving}
                className="hd-input mt-1.5 font-mono normal-case tracking-normal"
              />
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" disabled={isSaving || !apiKey.trim()} className="hd-btn hd-btn-primary hd-btn-sm">
                {isSaving ? 'Checking...' : 'Test & Save'}
              </button>

              {keyStatus?.hasKey && !isConfirmingRemove && (
                <button type="button" onClick={() => setIsConfirmingRemove(true)} disabled={isSaving} className="hd-btn hd-btn-sm">
                  Remove key
                </button>
              )}
              {isConfirmingRemove && (
                <>
                  <button type="button" onClick={remove} disabled={isSaving} className="hd-btn hd-btn-danger hd-btn-sm">
                    Confirm remove
                  </button>
                  <button type="button" onClick={() => setIsConfirmingRemove(false)} disabled={isSaving} className="hd-btn hd-btn-sm">
                    Cancel
                  </button>
                </>
              )}
            </div>
          </form>

          {error && <div role="alert" className="hd-alert hd-alert-bad mt-4 text-sm text-ink">{error}</div>}
          {success && <div role="status" className="hd-alert hd-alert-ok mt-4 text-sm text-ink">{success}</div>}

          <p className="mt-4 font-mono text-xs font-bold text-ink">
            Model in use: {model ?? '—'} (set by organisers)
          </p>

          <div className="mt-3 space-y-1.5 text-xs leading-relaxed text-charcoal">
            <p>
              This key is your own, and usage counts against your Google quota. Check Google&apos;s
              data-use terms for the free tier before using it.
            </p>
            <p>Your hint chats are logged and visible to organisers. Using hints never affects your score.</p>
          </div>
        </section>
      </div>
    </ParticipantLayout>
  );
}

export default function ProfilePage() {
  return (
    <AuthGuard requiredRole="PARTICIPANT">
      <Suspense fallback={<LoadingState message="Loading profile..." mode="full-page" />}>
        <ProfileContent />
      </Suspense>
    </AuthGuard>
  );
}
