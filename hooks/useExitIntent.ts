'use client';

import { useEffect, useRef, useState } from 'react';

const SESSION_KEY = 'return_prompt_shown';
const QUALIFY_MS = 60_000; // 60s of engagement before eligible
const IDLE_MS = 180_000; // 3 minutes idle
const MOUSELEAVE_Y_THRESHOLD = 10;

/**
 * Exit-intent / re-engagement hook.
 *
 * Returns `{ shouldShow, dismiss }`. `shouldShow` can become `true` at most
 * once per session (gated by sessionStorage), and only after the visitor has
 * been engaged for at least 60s. Triggers:
 *  - desktop `mouseleave` toward the browser chrome (clientY < 10)
 *  - `visibilitychange` → hidden (mobile/any device tab hide)
 *  - 3-minute idle timeout (reset on mousemove/keydown/scroll)
 *
 * All browser-API access is SSR-guarded.
 */
export function useExitIntent(): { shouldShow: boolean; dismiss: () => void } {
  const [shouldShow, setShouldShow] = useState(false);

  const qualifiedRef = useRef(false);
  const alreadyShownRef = useRef(false);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const qualifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function dismiss() {
    // Keep the sessionStorage gate set so it won't reappear this session.
    setShouldShow(false);
  }

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    // If already shown this session, never show again.
    try {
      if (window.sessionStorage.getItem(SESSION_KEY) === 'true') {
        alreadyShownRef.current = true;
        return;
      }
    } catch {
      /* sessionStorage may be unavailable (privacy mode) — continue without gate. */
    }

    const trigger = () => {
      if (!qualifiedRef.current) return;
      if (alreadyShownRef.current) return;
      alreadyShownRef.current = true;
      try {
        window.sessionStorage.setItem(SESSION_KEY, 'true');
      } catch {
        /* no-op */
      }
      setShouldShow(true);
    };

    const resetIdleTimer = () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => {
        trigger();
      }, IDLE_MS);
    };

    const onMouseLeave = (e: MouseEvent) => {
      if (e.clientY < MOUSELEAVE_Y_THRESHOLD) trigger();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') trigger();
    };

    const onActivity = () => {
      resetIdleTimer();
    };

    // Qualify after 60s of being on the page.
    qualifyTimerRef.current = setTimeout(() => {
      qualifiedRef.current = true;
    }, QUALIFY_MS);

    document.addEventListener('mouseleave', onMouseLeave);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('mousemove', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity);
    window.addEventListener('scroll', onActivity, { passive: true });

    // Start the idle countdown.
    resetIdleTimer();

    return () => {
      if (qualifyTimerRef.current) clearTimeout(qualifyTimerRef.current);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      document.removeEventListener('mouseleave', onMouseLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('mousemove', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('scroll', onActivity);
    };
  }, []);

  return { shouldShow, dismiss };
}
