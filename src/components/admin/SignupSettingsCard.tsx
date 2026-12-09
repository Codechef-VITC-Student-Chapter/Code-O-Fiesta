'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { registrationService, type SignupSettings } from '@/services/registration';

type SettingKey = 'signupsOpen' | 'requireEmailVerification';

/**
 * Admin switches for public, CTFd-style sign-up. Closed: only admin-registered
 * credentials work (event day). Open: anyone can create an account, confirm
 * their email, then create or join a team (weekly club practice).
 */
export default function SignupSettingsCard() {
  const [settings, setSettings] = useState<SignupSettings | null>(null);
  const [saving, setSaving] = useState<SettingKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSettings(await registrationService.getSignupSettings());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sign-up settings');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    registrationService
      .getSignupSettings()
      .then((res) => {
        if (!cancelled) setSettings(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load sign-up settings');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = async (key: SettingKey) => {
    if (!settings || saving) return;
    const next = !settings[key];

    if (
      key === 'signupsOpen' &&
      next &&
      !window.confirm('Open public sign-ups? Anyone with the site link will be able to create an account and a team.')
    ) {
      return;
    }

    if (
      key === 'requireEmailVerification' &&
      !next &&
      !window.confirm(
        'Stop requiring email verification? New accounts, and any waiting on a link, can then create or join teams without proving they own their email.',
      )
    ) {
      return;
    }

    setSaving(key);
    setError(null);
    try {
      await registrationService.updateSignupSettings({ [key]: next });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update sign-up settings');
    } finally {
      setSaving(null);
    }
  };

  const open = settings?.signupsOpen === true;
  const verify = settings?.requireEmailVerification !== false;
  const blockedByMail = Boolean(settings && open && verify && !settings.mailConfigured);

  return (
    <section className="hd-card p-5 sm:p-6 flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="hd-h3">Public sign-ups</h2>
            {settings && (
              <span className={`hd-badge ${open ? 'hd-badge-ok' : 'hd-badge-muted'}`}>{open ? 'Open' : 'Closed'}</span>
            )}
          </div>
          <p className="mt-1 text-sm text-charcoal max-w-2xl">
            {open
              ? 'Anyone can create an account at /signup, then create a team or join one with its team password. Close this for event day so only the credentials you register here work.'
              : 'Only teams registered here (with emailed credentials) can log in. Open it for practice sessions to let members sign up themselves.'}
          </p>
          {settings && (settings.teamlessAccounts ?? 0) > 0 && (
            <p className="mt-1 text-xs text-muted">
              {settings.teamlessAccounts} signed-up account{settings.teamlessAccounts === 1 ? '' : 's'} not on a team yet.
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => toggle('signupsOpen')}
          disabled={!settings || saving !== null}
          className={`hd-btn shrink-0 ${open ? 'hd-btn-danger' : 'hd-btn-primary'}`}
        >
          {saving === 'signupsOpen' ? 'SAVING...' : open ? 'CLOSE SIGN-UPS' : 'OPEN SIGN-UPS'}
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-4 justify-between border-t-2 border-[var(--border-subtle)] pt-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-bold">Email verification</h3>
            {settings && (
              <span className={`hd-badge ${verify ? 'hd-badge-ok' : 'hd-badge-warn'}`}>
                {verify ? 'Required' : 'Off'}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-charcoal max-w-2xl">
            {verify
              ? 'New accounts get a link by email and must click it before they can create or join a team.'
              : 'Accounts can create or join a team straight away. Nobody checks that people own the email they sign up with.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => toggle('requireEmailVerification')}
          disabled={!settings || saving !== null}
          className="hd-btn hd-btn-ghost shrink-0"
        >
          {saving === 'requireEmailVerification' ? 'SAVING...' : verify ? 'TURN OFF' : 'REQUIRE'}
        </button>
      </div>

      {blockedByMail && (
        <p role="alert" className="hd-alert hd-alert-warn">
          Sign-up is open but nobody can sign up: verification needs email, and the server can&apos;t send it. Set the
          SMTP_* variables and APP_URL (the site&apos;s public address), or turn verification off for this session.
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </section>
  );
}
