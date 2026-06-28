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
