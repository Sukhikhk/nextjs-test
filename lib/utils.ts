export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function fmtMoney(
  n: number,
  currency = "USD",
  opts?: { compact?: boolean }
): string {
  if (opts?.compact) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(n);
}

export function fmtNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function timeAgo(iso: string): string {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.floor(d / 30);
  return mo < 12 ? `${mo}mo ago` : `${Math.floor(mo / 12)}y ago`;
}

/* --------------------------- Identity utilities --------------------------- */
// Shared between the client analytics SDK init and the server-side identity
// resolution service. Keep these dependency-free so they run in both runtimes.

/** First-party persistent identity cookie (Phase 1). 365-day TTL. */
export const IDENTITY_COOKIE = "apdl_anon_id";
export const IDENTITY_COOKIE_TTL_DAYS = 365;

/** Consent cookie/flag gate. Persistent identity is only assigned with consent. */
export const CONSENT_COOKIE = "apdl_consent";

/**
 * Deterministic, low-entropy device fingerprint used only as a last-resort
 * stitching signal (priority 3). Intentionally coarse to limit it to a
 * best-effort merge hint rather than a precise tracker.
 */
export function deviceFingerprint(parts: {
  userAgent?: string;
  language?: string;
  timezone?: string;
  platform?: string;
}): string {
  const raw = [
    parts.userAgent ?? "",
    parts.language ?? "",
    parts.timezone ?? "",
    parts.platform ?? "",
  ].join("|");
  // FNV-1a 32-bit — deterministic and dependency-free.
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return "fp_" + (h >>> 0).toString(16).padStart(8, "0");
}

/** Read a cookie value in the browser. Returns null on the server. */
export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(
    new RegExp("(?:^|; )" + name.replace(/([.$?*|{}()[\]\\/+^])/g, "\\$1") + "=([^;]*)")
  );
  return match ? decodeURIComponent(match[1]) : null;
}

/** Write a first-party cookie in the browser (best-effort; ITP may shorten TTL). */
export function writeCookie(name: string, value: string, ttlDays: number): void {
  if (typeof document === "undefined") return;
  const maxAge = Math.floor(ttlDays * 86400);
  document.cookie =
    `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; SameSite=Lax`;
}

/** Has the user granted analytics consent? (GDPR/CCPA gate.) */
export function hasAnalyticsConsent(): boolean {
  if (typeof window !== "undefined") {
    const w = window as unknown as { __apdlConsent?: boolean };
    if (w.__apdlConsent === true) return true;
  }
  return readCookie(CONSENT_COOKIE) === "granted";
}

/** Generate a new anonymous identity id. */
export function newAnonId(): string {
  const rnd =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : Math.random().toString(16).slice(2) + Date.now().toString(16);
  return "anon_" + rnd.replace(/-/g, "");
}

/* --------------------------- Analytics: segmentation --------------------------- */
// Phase 1 diagnostic instrumentation for the above-the-fold optimization.
// These helpers attach device-type and referrer-source dimensions to events so
// the 53% non-scroll cohort can be segmented (mobile vs. referrer vs.
// scrolled-but-below-threshold). All emission is consent-gated.

export type DeviceType = "mobile" | "tablet" | "desktop";

/**
 * Coarse device-type classification from viewport width with a UA fallback.
 * Intentionally low-entropy — used as a reporting dimension, not a fingerprint.
 */
export function getDeviceType(): DeviceType {
  if (typeof window === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  const w = window.innerWidth || 0;
  if (/Mobi|Android|iPhone|iPod/i.test(ua) || (w > 0 && w < 640)) return "mobile";
  if (/iPad|Tablet/i.test(ua) || (w >= 640 && w < 1024)) return "tablet";
  return "desktop";
}

export type ReferrerSource = {
  /** Bucketed source: "direct" | "internal" | "search" | "social" | "referral" */
  bucket: "direct" | "internal" | "search" | "social" | "referral";
  /** Raw referrer hostname (empty for direct). Low-entropy reporting only. */
  host: string;
};

const SEARCH_HOSTS = ["google.", "bing.", "duckduckgo.", "yahoo.", "ecosia.", "baidu."];
const SOCIAL_HOSTS = [
  "facebook.",
  "fb.",
  "instagram.",
  "twitter.",
  "x.com",
  "t.co",
  "linkedin.",
  "lnkd.in",
  "reddit.",
  "youtube.",
  "tiktok.",
];

/** Classify the document referrer into a coarse acquisition-source bucket. */
export function getReferrerSource(): ReferrerSource {
  if (typeof document === "undefined") return { bucket: "direct", host: "" };
  const ref = document.referrer || "";
  if (!ref) return { bucket: "direct", host: "" };
  let host = "";
  try {
    host = new URL(ref).hostname.toLowerCase();
  } catch {
    return { bucket: "direct", host: "" };
  }
  const self =
    typeof window !== "undefined" ? window.location.hostname.toLowerCase() : "";
  if (self && host === self) return { bucket: "internal", host };
  if (SEARCH_HOSTS.some((h) => host.includes(h))) return { bucket: "search", host };
  if (SOCIAL_HOSTS.some((h) => host.includes(h))) return { bucket: "social", host };
  return { bucket: "referral", host };
}

/** Minimal shape of the analytics data layer used across the app. */
type ApdlEvent = Record<string, unknown> & { event: string };
type ApdlWindow = Window & {
  apdl?: { push: (e: ApdlEvent) => void } | ApdlEvent[];
  __apdlConsent?: boolean;
};

/**
 * Push an event to the `apdl` data layer, consent-gated. Supports both a
 * push-style sink (`apdl.push`) and a raw array data layer. No-ops on the
 * server or without consent.
 */
export function trackEvent(event: string, props: Record<string, unknown> = {}): void {
  if (typeof window === "undefined") return;
  if (!hasAnalyticsConsent()) return;
  const w = window as ApdlWindow;
  const layer = w.apdl ?? (w.apdl = []);
  const payload: ApdlEvent = {
    event,
    ts: Date.now(),
    // Phase 1 segmentation dimensions attached to every event.
    deviceType: getDeviceType(),
    ...(() => {
      const r = getReferrerSource();
      return { referrerBucket: r.bucket, referrerHost: r.host };
    })(),
    // Activation-framework context (session id + internal-user flag) attached
    // to every event so the funnel can be reconstructed as an ordered,
    // per-session sequence and internal/test traffic can be filtered out.
    ...activationContext(),
    ...props,
  };
  if (Array.isArray(layer)) layer.push(payload);
  else layer.push(payload);
}

/**
 * Scroll-depth thresholds (as fraction of full scrollable page height).
 *
 * Phase 1 change: the lowest threshold is 0.10 (10%). This is ADDITIVE — the
 * legacy 25/50/75/100 buckets are preserved for historical comparability, and
 * the new 0.10 bucket lets us distinguish "scrolled slightly but below the old
 * threshold" users from genuine non-scrollers. The lowest meaningful threshold
 * is now well below 25% of page height.
 */
export const SCROLL_DEPTH_THRESHOLDS = [0.1, 0.25, 0.5, 0.75, 1] as const;

/**
 * Instrument scroll-depth tracking on the current page. Fires one event per
 * threshold the user crosses (each at most once). Returns a cleanup function.
 * Consent-gated via trackEvent. Safe to call from a useEffect.
 */
export function initScrollDepthTracking(
  opts: { page?: string; thresholds?: readonly number[] } = {}
): () => void {
  if (typeof window === "undefined") return () => {};
  const thresholds = (opts.thresholds ?? SCROLL_DEPTH_THRESHOLDS)
    .slice()
    .sort((a, b) => a - b);
  const fired = new Set<number>();
  const page = opts.page ?? window.location.pathname;
  const startedAt = Date.now();

  const evaluate = () => {
    const doc = document.documentElement;
    const scrollable = Math.max(doc.scrollHeight - window.innerHeight, 0);
    // If the page is not scrollable, treat full-view as 100% depth.
    const depth = scrollable <= 0 ? 1 : Math.min(window.scrollY / scrollable, 1);
    for (const t of thresholds) {
      if (depth + 0.0001 >= t && !fired.has(t)) {
        fired.add(t);
        trackEvent("scroll_depth", {
          page,
          threshold: t,
          thresholdPct: Math.round(t * 100),
          // Flag the new low bucket so reporting can isolate "scrolled but
          // below the legacy 25% threshold" users without breaking old queries.
          isLowThreshold: t < 0.25,
          msSinceLoad: Date.now() - startedAt,
        });
      }
    }
  };

  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(() => {
      evaluate();
      ticking = false;
    });
  };

  // Evaluate once on init to capture pages that load already at full depth
  // (e.g., short pages) and to baseline the 0% cohort.
  evaluate();
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });

  return () => {
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onScroll);
  };
}

/* ----------------------- Activation funnel (Phase 1) ---------------------- */
// First-visit activation framework — INSTRUMENTATION ONLY.
//
// Scope note (per proposal): Phase 1 is instrumentation + qualitative research.
// Phase 2 (the onboarding UI flow) and the concrete "aha moment" action are
// GATED on qualitative outreach to the June 22 cohort and a minimum cohort
// size (100 users; current scale ~44). This module ships the event schema so
// the funnel is captured now and is ready to reconstruct Day-1/Day-7 retention
// vs. aha-completion once acquisition scales — WITHOUT presuming the aha action
// or building the onboarding flow.
//
// All events flow through `trackEvent`, so they inherit the existing
// consent gate AND the APDL SDK sink/identity (see components/APDLInit.tsx).
// This avoids a parallel emitter and keeps funnel events on the same identity
// graph as the rest of the app.

/**
 * Ordered activation-funnel steps. The numeric `order` lets analytics
 * reconstruct ordered, per-session sequences (funnel queries) rather than the
 * previous page-view-only counts.
 *
 * NOTE: `aha_moment` is intentionally a placeholder here. The specific action
 * that constitutes the "aha moment" is UNKNOWN until qualitative research
 * completes; emit it only via `trackAhaMoment()` (flag-gated) once defined.
 */
export const ACTIVATION_STEPS = {
  LANDING: { name: "landing", order: 1 },
  KEY_FEATURE_INTERACTION: { name: "key_feature_interaction", order: 2 },
  AHA_MOMENT: { name: "aha_moment", order: 3 },
  RETURN_TRIGGER: { name: "return_trigger", order: 4 },
} as const;

export type ActivationStepName =
  (typeof ACTIVATION_STEPS)[keyof typeof ACTIVATION_STEPS]["name"];

const ACTIVATION_SESSION_KEY = "apdl_activation_session";
const ACTIVATION_INTERNAL_KEY = "__apdlInternalUser";

type ActivationWindow = Window & {
  [ACTIVATION_INTERNAL_KEY]?: boolean;
  __apdlResolvedUserId?: string | null;
};

/**
 * Stable per-session id for the activation funnel. Persisted in sessionStorage
 * so all funnel steps within a single first visit share one id (enabling
 * ordered per-session funnel queries). Falls back to an in-memory id if
 * sessionStorage is unavailable (e.g. privacy mode).
 */
let inMemorySessionId: string | null = null;
export function getActivationSessionId(): string {
  if (typeof window === "undefined") {
    return inMemorySessionId ?? (inMemorySessionId = "sess_ssr");
  }
  try {
    const existing = window.sessionStorage.getItem(ACTIVATION_SESSION_KEY);
    if (existing) return existing;
    const id =
      "sess_" +
      (typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID().replace(/-/g, "")
        : Math.random().toString(16).slice(2) + Date.now().toString(16));
    window.sessionStorage.setItem(ACTIVATION_SESSION_KEY, id);
    return id;
  } catch {
    return inMemorySessionId ?? (inMemorySessionId = "sess_mem_" + Date.now().toString(16));
  }
}

/**
 * Internal-user exclusion hook (proposal dependency: "Internal user exclusion
 * filter to prevent test traffic from contaminating activation metrics").
 *
 * This does NOT decide who is internal — it exposes a flag that the identity
 * resolution path (APDLInit) can set once it knows the resolved user, so every
 * event is tagged `isInternal` and analytics can filter test traffic out.
 * Default is `false` (treat as real traffic) until proven internal.
 */
export function setInternalUser(isInternal: boolean): void {
  if (typeof window === "undefined") return;
  (window as ActivationWindow)[ACTIVATION_INTERNAL_KEY] = isInternal;
}

export function isInternalUser(): boolean {
  if (typeof window === "undefined") return false;
  return (window as ActivationWindow)[ACTIVATION_INTERNAL_KEY] === true;
}

/** Context attached to every event so the funnel is session- and identity-aware. */
function activationContext(): Record<string, unknown> {
  return {
    activationSessionId: getActivationSessionId(),
    isInternal: isInternalUser(),
  };
}

/**
 * Emit an ordered activation-funnel step through the shared analytics sink.
 *
 * @param step  One of ACTIVATION_STEPS (except AHA_MOMENT — use trackAhaMoment).
 * @param props Additional low-entropy reporting dimensions (e.g. which feature).
 */
export function trackFunnelStep(
  step: { name: ActivationStepName; order: number },
  props: Record<string, unknown> = {}
): void {
  trackEvent("activation_funnel_step", {
    funnelStep: step.name,
    funnelStepOrder: step.order,
    ...props,
  });
}

/**
 * Flag gate for the aha-moment event.
 *
 * The aha action is UNDEFINED until qualitative research (June 22 cohort)
 * identifies the expected-vs-actual value gap. Until then this is OFF, so no
 * guessed aha event contaminates the funnel. When research defines the action,
 * flip this flag (ideally via a real feature-flag/env source) and instrument
 * the concrete call site.
 *
 * TODO(Phase 2, gated): replace with a real flag source once the aha action is
 * agreed, then wire `trackAhaMoment()` into that concrete action.
 */
export const AHA_MOMENT_DEFINED = false;

/**
 * Emit the aha-moment funnel step. No-ops until AHA_MOMENT_DEFINED is true, so
 * this can be wired into a candidate call site now without shipping a guessed
 * definition into production analytics.
 */
export function trackAhaMoment(
  props: Record<string, unknown> = {}
): void {
  if (!AHA_MOMENT_DEFINED) {
    // Intentionally a no-op until the aha action is defined by research.
    return;
  }
  trackFunnelStep(ACTIVATION_STEPS.AHA_MOMENT, props);
}
