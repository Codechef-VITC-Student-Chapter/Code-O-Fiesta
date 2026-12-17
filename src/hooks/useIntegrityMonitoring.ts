import { useEffect, useRef } from 'react';

// Reason recorded when an away session that began on an earlier page load
// (the participant left, then reloaded) is closed by this one.
const RESUMED_REASON = 'PAGE_RELOAD';

export function useIntegrityMonitoring(isActive: boolean, problemId: string | null = null) {
  const awaySessionRef = useRef<{
    active: boolean;
    startedAt: number | null;
    reasons: Set<string>;
  }>({
    active: false,
    startedAt: null,
    reasons: new Set(),
  });

  // Read through a ref so the handlers always report the current problem.
  const problemIdRef = useRef(problemId);
  useEffect(() => {
    problemIdRef.current = problemId;
  }, [problemId]);

  const reportEvent = async (type: 'START' | 'END', payload: Record<string, unknown>) => {
    try {
      await fetch('/api/integrity/activity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, problemId: problemIdRef.current, ...payload }),
      });
    } catch (e) {
      console.error('Integrity reporting failed', e);
    }
  };

  const isPresent = () =>
    !document.hidden && document.hasFocus() && Boolean(document.fullscreenElement);

  const handleLeave = (reason: string) => {
    const state = awaySessionRef.current;
    state.reasons.add(reason);

    if (!state.active) {
      state.active = true;
      state.startedAt = Date.now();
      reportEvent('START', { reasons: Array.from(state.reasons) });
    }
  };

  const handleReturn = () => {
    // Check if completely returned: visible, focused, and in fullscreen
    if (!isPresent()) return;

    const state = awaySessionRef.current;
    if (state.active) {
      const duration = Math.max(0, Date.now() - (state.startedAt || Date.now()));
      reportEvent('END', {
        reasons: Array.from(state.reasons),
        durationMs: duration,
      });
      state.active = false;
      state.startedAt = null;
      state.reasons.clear();
    }
  };

  useEffect(() => {
    if (!isActive) return;

    const onVisibilityChange = () => {
      if (document.hidden) handleLeave('TAB_HIDDEN');
      else handleReturn();
    };

    const onBlur = () => {
      handleLeave('WINDOW_BLUR');
    };

    const onFocus = () => {
      handleReturn();
    };

    const onFullscreenChange = () => {
      if (!document.fullscreenElement) handleLeave('FULLSCREEN_EXIT');
      else handleReturn();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('fullscreenchange', onFullscreenChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
    // The handlers only read refs, so they never go stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  // Opening the IDE outside fullscreen (first visit, or arriving from the
  // dashboard) is not leaving it: the IDE stays behind the fullscreen gate
  // until the participant enters. Only an away session that is still open on
  // the server, i.e. one that began before a reload, carries over. It is
  // closed, and counted, once the participant is back in fullscreen.
  // Runs once per mount so one open session can't be counted twice.
  useEffect(() => {
    if (!isActive) return;

    let disposed = false;

    fetch('/api/integrity/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((status: { openAwaySessionStartedAt?: string | null } | null) => {
        const startedAt = status?.openAwaySessionStartedAt
          ? Date.parse(status.openAwaySessionStartedAt)
          : NaN;
        const state = awaySessionRef.current;
        if (disposed || state.active || Number.isNaN(startedAt)) return;

        state.active = true;
        state.startedAt = startedAt;
        state.reasons.add(RESUMED_REASON);
        handleReturn();
      })
      .catch((e) => console.error('Integrity status check failed', e));

    return () => {
      disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);
}
