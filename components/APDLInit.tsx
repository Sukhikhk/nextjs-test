'use client';

import { useEffect } from 'react';
import { APDL } from '@apdl-oss/sdk';
import {
  IDENTITY_COOKIE,
  IDENTITY_COOKIE_TTL_DAYS,
  deviceFingerprint,
  hasAnalyticsConsent,
  readCookie,
  setInternalUser,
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

/**
 * Activation framework (Phase 1): internal-user exclusion.
 *
 * Proposal dependency: "Internal user exclusion filter to prevent test traffic
 * from contaminating activation metrics." We tag traffic as internal at the
 * identity-resolution point (the one place that knows the resolved user) so the
 * shared analytics sink stamps every event with `isInternal` and the retention
 * dashboard can filter test traffic out.
 *
 * Heuristics kept intentionally conservative (default: NOT internal):
 *  - explicit override via NEXT_PUBLIC_APDL_INTERNAL=true (CI / staff builds)
 *  - a resolved identity flagged internal by the identity service (prefix)
 *
 * TODO(Phase 1): replace the prefix heuristic with the authoritative internal
 * list once the identity service exposes an `internal` attribute.
 */
function detectInternalUser(resolvedUserId: string | null): boolean {
  const envFlag =
    (process.env.NEXT_PUBLIC_APDL_INTERNAL ?? '').toLowerCase() === 'true';
  if (envFlag) return true;
  if (resolvedUserId && /^(internal_|staff_|test_)/i.test(resolvedUserId)) {
    return true;
  }
  return false;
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

      // Activation Phase 1: stamp internal/test traffic so it can be excluded
      // from activation + retention metrics. Set before any funnel event fires.
      setInternalUser(detectInternalUser(resolvedUserId));

      // Expose the resolved identity for funnel context (kept alongside the
      // SDK's own identity so activation events join on the same id).
      (window as Window & { __apdlResolvedUserId?: string | null }).__apdlResolvedUserId =
        resolvedUserId;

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
