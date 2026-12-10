'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';

import {
  APPROVED_MODELS,
  ASSISTANT_LEVELS,
  ASSISTANT_LIMITS,
  ASSISTANT_ROUNDS,
  type AssistantLevel,
  type AssistantSettings,
} from '@/config/assistant';
import { apiCall } from '@/lib/api';

const CUSTOM = '__custom__';
const LEVEL_LABELS: Record<AssistantLevel, string> = {
  off: 'Off',
  syntax: 'Syntax only',
  nudge: 'Nudge',
};

const isApproved = (model: string) =>
  APPROVED_MODELS.some((approved) => approved.id === model);

export default function HintAssistantPanel() {
  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [testKeyConfigured, setTestKeyConfigured] = useState(true);
  const [encryptionConfigured, setEncryptionConfigured] = useState(true);
  const [useCustomModel, setUseCustomModel] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    apiCall('/api/admin/settings')
      .then((data) => {
        setSettings(data.assistant);
        setTestKeyConfigured(data.testKeyConfigured);
        setEncryptionConfigured(data.encryptionConfigured);
        setUseCustomModel(!isApproved(data.assistant.model));
      })
      .catch((err) => setMessage({ ok: false, text: err.message }));
  }, []);

  if (!settings) {
    return (
      <section className="hd-card p-5">
        <h2 className="hd-h3 text-ink">Hint Assistant</h2>
        <p className="mt-2 text-xs text-charcoal">{message?.text ?? 'Loading...'}</p>
      </section>
    );
  }

  const update = (patch: Partial<AssistantSettings>) => {
    setSettings({ ...settings, ...patch });
    setMessage(null);
  };

  const updateRound = (
    round: (typeof ASSISTANT_ROUNDS)[number],
    patch: Partial<AssistantSettings['perRound'][1]>,
  ) => {
    update({
      perRound: {
        ...settings.perRound,
        [round]: { ...settings.perRound[round], ...patch },
      },
    });
  };

  const test = async () => {
    setIsTesting(true);
    setMessage(null);
    try {
      const result = await apiCall('/api/admin/assistant/test-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: settings.model }),
      });
      setMessage(
        result.ok
          ? { ok: true, text: `${result.model} works. ${result.latencyMs} ms, ${result.tokens} tokens.` }
          : { ok: false, text: result.message },
      );
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Test failed.' });
    } finally {
      setIsTesting(false);
    }
  };

  const save = async () => {
    setIsSaving(true);
    setMessage(null);
    try {
      const saved = await apiCall('/api/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assistant: {
            enabled: settings.enabled,
            model: settings.model,
            fallbackModel: settings.fallbackModel,
            rateLimitMessages: settings.rateLimitMessages,
            maxSnippetLines: settings.maxSnippetLines,
            perRound: settings.perRound,
          },
        }),
      });
      setSettings(saved.assistant);
      setMessage({ ok: true, text: 'Hint Assistant settings saved.' });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Could not save settings.' });
    } finally {
      setIsSaving(false);
    }
  };

  const isBusy = isSaving || isTesting;

  return (
    <section className="hd-card p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="hd-h3 text-ink">Hint Assistant</h2>
          <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-charcoal">
            Participants use their own Gemini keys. Every chat is logged. A round stays off until you set a level for it.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/admin/assistant" className="hd-btn hd-btn-sm">View AI usage</Link>
          <button
            type="button"
            role="switch"
            aria-checked={settings.enabled}
            aria-label="Hint Assistant master switch"
            onClick={() => update({ enabled: !settings.enabled })}
            disabled={isBusy}
            className={`relative inline-flex h-8 w-16 shrink-0 items-center rounded-full border-2 border-ink transition-colors ${settings.enabled ? 'bg-ok' : 'bg-sand'}`}
          >
            <span className={`inline-block h-6 w-6 transform rounded-full border-2 border-ink bg-paper transition-transform ${settings.enabled ? 'translate-x-8' : 'translate-x-0.5'}`} />
          </button>
        </div>
      </div>

      {(!testKeyConfigured || !encryptionConfigured) && (
        <div role="alert" className="hd-alert hd-alert-warn mb-4 text-xs text-ink">
          {!encryptionConfigured && 'AI_KEY_ENCRYPTION_SECRET is missing or invalid, so participants cannot save keys. '}
          {!testKeyConfigured && 'GEMINI_ADMIN_TEST_KEY is not set, so models cannot be tested or saved.'}
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <label className="hd-field-label">
          Model
          <select
            aria-label="Model"
            value={useCustomModel ? CUSTOM : settings.model}
            disabled={isBusy}
            onChange={(event) => {
              const value = event.target.value;
              setUseCustomModel(value === CUSTOM);
              if (value !== CUSTOM) update({ model: value });
            }}
            className="hd-input mt-1.5 font-mono normal-case tracking-normal"
          >
            {APPROVED_MODELS.map((model) => (
              <option key={model.id} value={model.id}>{model.label}</option>
            ))}
            <option value={CUSTOM}>Other model ID...</option>
          </select>
        </label>

        {useCustomModel && (
          <label className="hd-field-label">
            Custom model ID
            <input
              value={settings.model}
              disabled={isBusy}
              onChange={(event) => update({ model: event.target.value.trim() })}
              className="hd-input mt-1.5 font-mono normal-case tracking-normal"
            />
          </label>
        )}

        <label className="hd-field-label">
          Fallback model (optional)
          <input
            value={settings.fallbackModel}
            disabled={isBusy}
            placeholder="None"
            onChange={(event) => update({ fallbackModel: event.target.value.trim() })}
            className="hd-input mt-1.5 font-mono normal-case tracking-normal"
          />
        </label>

        <label className="hd-field-label">
          Messages per 30 seconds
          <select
            value={settings.rateLimitMessages}
            disabled={isBusy}
            onChange={(event) => update({ rateLimitMessages: Number(event.target.value) })}
            className="hd-input mt-1.5 font-mono normal-case tracking-normal"
          >
            {[3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>

        <label className="hd-field-label">
          Max code lines in a reply
          <input
            type="number"
            min={ASSISTANT_LIMITS.minSnippetLines}
            max={ASSISTANT_LIMITS.maxSnippetLines}
            value={settings.maxSnippetLines}
            disabled={isBusy}
            onChange={(event) => update({ maxSnippetLines: Number(event.target.value) })}
            className="hd-input mt-1.5 font-mono normal-case tracking-normal"
          />
        </label>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="hd-table min-w-[560px] text-left text-sm">
          <thead>
            <tr>
              <th className="px-3">Round</th>
              <th className="px-3">Hint level</th>
              <th className="px-3">Hints per user</th>
              <th className="px-3">Model override</th>
            </tr>
          </thead>
          <tbody>
            {ASSISTANT_ROUNDS.map((round) => {
              const value = settings.perRound[round];
              return (
                <tr key={round}>
                  <td className="px-3 font-bold">Round {round}</td>
                  <td className="px-3">
                    <select
                      aria-label={`Round ${round} hint level`}
                      value={value.level}
                      disabled={isBusy}
                      onChange={(event) => updateRound(round, { level: event.target.value as AssistantLevel })}
                      className="hd-input font-mono normal-case tracking-normal"
                    >
                      {ASSISTANT_LEVELS.map((level) => (
                        <option key={level} value={level}>{LEVEL_LABELS[level]}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3">
                    <input
                      type="number"
                      min={1}
                      aria-label={`Round ${round} hints per user`}
                      placeholder="No limit"
                      value={value.maxMessages ?? ''}
                      disabled={isBusy}
                      onChange={(event) =>
                        updateRound(round, {
                          maxMessages: event.target.value === '' ? null : Number(event.target.value),
                        })
                      }
                      className="hd-input w-36 font-mono normal-case tracking-normal"
                    />
                  </td>
                  <td className="px-3">
                    <input
                      aria-label={`Round ${round} model override`}
                      placeholder="Use global model"
                      value={value.model}
                      disabled={isBusy}
                      onChange={(event) => updateRound(round, { model: event.target.value.trim() })}
                      className="hd-input font-mono normal-case tracking-normal"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {settings.perRound[3].level === 'nudge' && (
        <div role="alert" className="hd-alert hd-alert-warn mt-3 text-xs text-ink">
          Syntax only is recommended for Round 3, because nudges can help with its constraints.
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={test} disabled={isBusy || !settings.model} className="hd-btn hd-btn-sm">
          {isTesting ? 'TESTING...' : 'TEST MODEL'}
        </button>
        <button type="button" onClick={save} disabled={isBusy} className="hd-btn hd-btn-primary hd-btn-sm">
          {isSaving ? 'TESTING & SAVING...' : 'SAVE SETTINGS'}
        </button>
        {message && (
          <span role="status" className={`text-xs font-medium ${message.ok ? 'text-[#0f5b31]' : 'text-[#8f1a10]'}`}>
            {message.text}
          </span>
        )}
      </div>
    </section>
  );
}
