// Lightweight, dependency-free analytics instrumentation layer (Phase 1).
//
// Purpose: anchor all future retention analysis to a single, explicitly-named
// "activation event" (the aha-moment / leading indicator for Day-7 retention)
// rather than page view → page view.
//
// IMPORTANT (per product spec): the *canonical* activation event must be
// grounded in qualitative outreach to the June 22 cohort before the onboarding
// overlay (Phase 2) is designed. Until that outreach finalizes the definition,
// `ACTIVATION_EVENT` below is a documented, easily-swappable placeholder set to
// the strongest existing candidate in the marketing funnel (first demo-request
// submission). Changing the activation event later is a one-line edit here —
// instrumentation does not need to be redone.
//
// This module is safe to import from client components only (it touches
// `window`, `document`, and `localStorage`). It is consent-gated and idempotent
// for "first occurrence" semantics.

import {
  hasAnalyticsConsent,
  newAnonId,
  readCookie,
  writeCookie,
  IDENTITY_COOKIE,
  IDENTITY_COOKIE_TTL_DAYS,
} from "@/lib/utils";

/* ------------------------------ Event catalog ----------------------------- */

/**
 * Named events we instrument. Keep this list explicit and small — every event
 * here is something we intend to analyze, not incidental telemetry.
 */
export type AnalyticsEventName =
  | "demo_request_submitted"
  | "contact_message_submitted";

/**
 * THE activation event. This is the single leading indicator that all retention
 * analysis anchors to. Defined in one place so it can be re-pointed once the
 * June 22 cohort outreach finalizes the true core-value action.
 */
export const ACTIVATION_EVENT: AnalyticsEventName = "demo_request_submitted";

/** localStorage key prefix recording the first time an event occurred. */
const FIRST_SEEN_PREFIX = "apdl_event_first:";

/** localStorage key recording first activation timestamp (Phase 3 anchor). */
export const ACTIVATION_FIRST_SEEN_KEY = `${FIRST_SEEN_PREFIX}${ACTIVATION_EVENT}`;

/* ------------------------------- Internals -------------------------------- */

function ensureAnonId(): string | null {
  if (typeof document === "undefined") return null;
  let id = readCookie(IDENTITY_COOKIE);
  if (!id) {
    // Only mint a persistent id when consent is present (matches Phase 1 rules).
    if (!hasAnalyticsConsent()) return null;
    id = newAnonId();
    writeCookie(IDENTITY_COOKIE, id, IDENTITY_COOKIE_TTL_DAYS);
  }
  return id;
}

function lsGet(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function lsSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    /* storage may be unavailable (private mode, quota) — fail soft */
  }
}

function deliver(payload: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  const endpoint = "/api/events";
  try {
    const body = JSON.stringify(payload);
    if (navigator.sendBeacon) {
      const ok = navigator.sendBeacon(
        endpoint,
        new Blob([body], { type: "application/json" })
      );
      if (ok) return;
    }
    // Fallback for browsers without sendBeacon or when it returns false.
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* never let instrumentation break the user flow */
  }
}

/* -------------------------------- Public API ------------------------------ */

/**
 * Track a named analytics event. Consent-gated and best-effort: failures are
 * swallowed so instrumentation can never break a user-facing flow.
 *
 * Returns `true` if this was the *first* time the event was recorded on this
 * device (useful for activation/aha-moment semantics), otherwise `false`.
 */
export function trackEvent(
  name: AnalyticsEventName,
  props?: Record<string, unknown>
): boolean {
  if (typeof window === "undefined") return false;
  if (!hasAnalyticsConsent()) return false;

  const anonId = ensureAnonId();
  const now = new Date().toISOString();

  const firstSeenKey = `${FIRST_SEEN_PREFIX}${name}`;
  const isFirst = lsGet(firstSeenKey) === null;
  if (isFirst) lsSet(firstSeenKey, now);

  deliver({
    type: "event",
    name,
    anonId,
    at: now,
    isFirstOccurrence: isFirst,
    isActivation: name === ACTIVATION_EVENT,
    props: props ?? {},
  });

  return isFirst;
}

/**
 * Convenience wrapper that records the canonical activation event. Returns
 * `true` on the user's first activation (the aha-moment), `false` thereafter.
 */
export function trackActivation(props?: Record<string, unknown>): boolean {
  return trackEvent(ACTIVATION_EVENT, props);
}

/** Has this device ever reached the activation event? (Phase 3 trigger input.) */
export function hasActivated(): boolean {
  return lsGet(ACTIVATION_FIRST_SEEN_KEY) !== null;
}

/** Timestamp (ISO) of first activation, or null if never. (Phase 3 anchor.) */
export function activationTimestamp(): string | null {
  return lsGet(ACTIVATION_FIRST_SEEN_KEY);
}
