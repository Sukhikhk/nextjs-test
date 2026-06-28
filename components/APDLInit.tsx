'use client';

import { useEffect } from 'react';
import { APDL } from '@apdl-oss/sdk';
import {
  IDENTITY_COOKIE,
  IDENTITY_COOKIE_TTL_DAYS,
  deviceFingerprint,
  hasAnalyticsConsent,
  readCookie,
  writeCookie,
} from '@/lib/utils';

/**
 * Phase 1: resolve (or assign) a persistent first-party identity before the
 * analytics SDK initializes, so events carry a stable, cross-session
 * distinctId instead of a per-session anonymous id. Identity assignment is
 * gated on analytics consent (GDPR/CCPA).
 *
 * The persistent cookie is set server-side by /api/identity (to survive
 * Safari/ITP TTL capping); we mirror it client-side as a fast path.
 */
async function resolvePersistentIdentity(): Promise<{
  resolvedUserId: string | null;
  anonId: string | null;
}> {
  if (!hasAnalyticsConsent()) {
    return { resolvedUserId: null, anonId: null };
  }

  const fingerprint = deviceFingerprint({
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    language: typeof navigator !== 'undefined' ? navigator.language : '',
    timezone:
      typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : '',
    platform:
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { platform?: string }).platform ?? ''
        : '',
  });

  const existing = readCookie(IDENTITY_COOKIE);

  try {
    const res = await fetch('/api/identity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        anonId: existing,
        fingerprint,
        consent: true,
      }),
    });
    if (!res.ok) throw new Error(`identity resolve failed: ${res.status}`);
    const data = (await res.json()) as {
      resolved_user_id: string | null;
      anon_id: string | null;
    };
    // Mirror the server-set cookie locally as a fast path for next load.
    if (data.anon_id) {
      writeCookie(IDENTITY_COOKIE, data.anon_id, IDENTITY_COOKIE_TTL_DAYS);
    }
    return {
      resolvedUserId: data.resolved_user_id,
      anonId: data.anon_id,
    };
  } catch (err) {
    console.warn('[APDL] identity resolution failed; continuing without stitching', err);
    return { resolvedUserId: existing, anonId: existing };
  }
}

export default function APDLInit() {
  useEffect(() => {
    const endpoint = process.env.NEXT_PUBLIC_APDL_URL;
    const clientKey = process.env.NEXT_PUBLIC_APDL_CLIENT_KEY;

    if (!endpoint || !clientKey) {
      console.warn(
        '[APDL] init skipped: set NEXT_PUBLIC_APDL_URL and NEXT_PUBLIC_APDL_CLIENT_KEY in .env.local',
      );
      return;
    }

    let apdl: ReturnType<typeof APDL.init> | undefined;
    let cancelled = false;

    (async () => {
      const { resolvedUserId, anonId } = await resolvePersistentIdentity();
      if (cancelled) return;

      apdl = APDL.init({
        endpoint,
        auth: { clientKey },
        autoCapture: true,
        privacyMode: 'standard',
        // Phase 1/3: use the persistent resolved identity as the canonical
        // distinctId so cross-session events join on resolved_user_id rather
        // than a per-session anonymous id.
        ...(resolvedUserId
          ? { identity: resolvedUserId, distinctId: resolvedUserId }
          : {}),
        ...(anonId ? { anonymousId: anonId } : {}),
      });
    })();

    return () => {
      cancelled = true;
      apdl?.shutdown();
    };
  }, []);

  return null;
}
