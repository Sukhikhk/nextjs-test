'use client';

import { APDL } from '@apdl-oss/sdk';

/**
 * Shared client-side analytics helper for the re-engagement prompt.
 *
 * Per APDL_SDK_JS.md, events MUST be emitted through the SDK's own `track` API
 * (via `APDL.init()`, which returns the app's existing env-configured client)
 * so they carry the resolved identity and reach the ingestion backend. We do
 * NOT push to a `window.*` global or `dataLayer` as the real sink.
 *
 * We ALSO dispatch a `CustomEvent` and `console.info` purely for devtools
 * observability during development — these are supplementary, not the sink.
 */
export function trackEvent(
  name: string,
  payload: Record<string, unknown> = {}
): void {
  if (typeof window === 'undefined') return;

  // Primary, real sink: the APDL SDK. APDL.init() is an idempotent singleton
  // and reuses the client already initialized by components/APDLInit.tsx.
  try {
    const apdl = APDL.init();
    apdl.track(name, payload);
  } catch (err) {
    console.warn('[analytics] APDL track failed', err);
  }

  // Supplementary devtools observability (not a real analytics sink).
  try {
    window.dispatchEvent(new CustomEvent(name, { detail: payload }));
  } catch {
    /* no-op */
  }
  console.info(`[analytics] ${name}`, payload);
}
