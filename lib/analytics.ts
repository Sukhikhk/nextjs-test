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
 * `APDL.init` is an idempotent singleton keyed by the client key, so passing
 * the same env config that `components/APDLInit.tsx` uses returns the SAME
 * client instance rather than opening a second one. We pass config here only
 * because the installed SDK's types require an argument.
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
  const endpoint = process.env.NEXT_PUBLIC_APDL_URL;
  const clientKey = process.env.NEXT_PUBLIC_APDL_CLIENT_KEY;

  if (endpoint && clientKey) {
    try {
      const apdl = APDL.init({ endpoint, auth: { clientKey } });
      apdl.track(name, payload);
    } catch (err) {
      console.warn('[analytics] APDL track failed', err);
    }
  } else {
    console.warn(
      '[analytics] APDL env not configured; event emitted to devtools only',
    );
  }

  // Supplementary devtools observability (not a real analytics sink).
  try {
    window.dispatchEvent(new CustomEvent(name, { detail: payload }));
  } catch {
    /* no-op */
  }
  console.info(`[analytics] ${name}`, payload);
}
