import { APDL } from "@apdl-oss/sdk";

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

/* --------------------------- Analytics: emission --------------------------- */
// IMPORTANT: events must be emitted through the APDL SDK's own `track` so they
// carry the app's resolved identity and reach the ingestion backend. The SDK
// does NOT read `window.apdl` / any array data layer — pushing there lands on
// no backend. `APDL.init()` is an idempotent, SSR-safe singleton that reuses
// the client bootstrapped in components/APDLInit.tsx (keyed by the env client
// key), so calling it here with the same env config resolves to that SAME
// instance rather than opening a new one. See APDL_SDK_JS.md.

/**
 * Resolve the app's shared APDL client, or null if it can't be initialised
 * (server, or env not configured — matching APDLInit's own guard).
 *
 * The published SDK types require a config argument to `APDL.init()`, so we
 * pass the same env-derived config APDLInit uses. init() is idempotent (keyed
 * by client key) so this returns the already-bootstrapped singleton.
 */
function getApdlClient(): ReturnType<typeof APDL.init> | null {
  if (typeof window === "undefined") return null;
  const endpoint = process.env.NEXT_PUBLIC_APDL_URL;
  const clientKey = process.env.NEXT_PUBLIC_APDL_CLIENT_KEY;
  if (!endpoint || !clientKey) return null;
  return APDL.init({ endpoint, auth: { clientKey } });
}

/** Standard segmentation dimensions attached to every event. */
function segmentationProps(): Record<string, unknown> {
  const r = getReferrerSource();
  return {
    deviceType: getDeviceType(),
    referrerBucket: r.bucket,
    referrerHost: r.host,
  };
}

/**
 * Emit an analytics event through the APDL SDK.
 *
 * No-ops on the server (so `APDL.init()` only runs in the browser, reusing the
 * client bootstrapped by components/APDLInit.tsx). Consent is enforced inside
 * the SDK; we keep the local gate as a cheap early-out that matches prior
 * behavior. Defensive: if the SDK is inert/unavailable, this quietly no-ops
 * rather than throwing.
 */
export function trackEvent(event: string, props: Record<string, unknown> = {}): void {
  if (typeof window === "undefined") return;
  if (!hasAnalyticsConsent()) return;
  try {
    // Reuse the app's env-configured client (idempotent singleton).
    const client = getApdlClient();
    if (!client) return;
    client.track(event, {
      ts: Date.now(),
      ...segmentationProps(),
      ...props,
    });
  } catch {
    // SDK inert/unavailable — nothing to do.
  }
}

/* --------------------------- Activation instrumentation --------------------------- */
// Phase 2 of the first-visit activation framework.
//
// The only CONFIRMED conversion action in the dataset is a form submission, so
// `activation_complete` is emitted on successful submit of the primary lead
// forms (hero email capture, demo request, contact). Each call passes a
// `method` so the eventual aha-moment analysis (Phase 1, still pending product
// alignment) can attribute activation to a specific action.
//
// TODO(Phase 1): once the aha moment is defined via qualitative outreach to the
// June 22 cohort, point `trackActivation` at that specific action (and revisit
// whether every form submit should count).
// TODO(Phase 3): build the in-session onboarding UI (progress indicator,
// contextual tooltips, single above-the-fold CTA) that guides first-time
// visitors toward the confirmed aha moment. Must be dismissible and must not
// interfere with the existing form submission flow.
// TODO(Retention): Day-1 / Day-7 cohort measurement keys off this event, but is
// blocked on the retention-query bug fix (empty-cohort bug) landing first.

/** Canonical activation event name shared by all activation call sites. */
export const ACTIVATION_EVENT = "activation_complete";

/** Sources that currently count as activation (confirmed conversion actions). */
export type ActivationMethod =
  | "hero_email_capture"
  | "demo_request"
  | "contact_form";

/**
 * Emit the named activation event. Thin wrapper over `trackEvent` so the event
 * name stays consistent across call sites and the retention framework can rely
 * on a single milestone.
 */
export function trackActivation(
  method: ActivationMethod,
  props: Record<string, unknown> = {}
): void {
  trackEvent(ACTIVATION_EVENT, { method, ...props });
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
