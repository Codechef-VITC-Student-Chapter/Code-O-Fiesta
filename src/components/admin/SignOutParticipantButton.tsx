'use client';

import React, { useState } from 'react';
import { mutate } from 'swr';
import { signOutParticipant } from '@/lib/deviceEvents';

/**
 * Frees a participant's account from the device it is signed in on, so a
 * refused login on another device can go through. Shown on blocked logins.
 */
export default function SignOutParticipantButton({
  userId,
  who,
}: {
  userId: string;
  who: string;
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const handleClick = async () => {
    if (!window.confirm(`Sign ${who} out of their current device so they can sign in on the new one?`)) return;
    setState('busy');
    try {
      const { signedOut } = await signOutParticipant(userId);
      setState('done');
      setMessage(signedOut ? 'Signed out. They can log in now.' : 'Was not signed in. They can log in now.');
      mutate('/api/admin/device-events');
    } catch (err) {
      setState('error');
      setMessage(err instanceof Error ? err.message : 'Sign out failed');
    }
  };

  if (state === 'done') {
    return <span className="text-xs font-bold text-ok">{message}</span>;
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={state === 'busy'}
        className="hd-btn hd-btn-danger hd-btn-sm whitespace-nowrap"
      >
        {state === 'busy' ? 'Signing out…' : 'Sign out old device'}
      </button>
      {state === 'error' && <span className="text-xs text-bad">{message}</span>}
    </span>
  );
}
