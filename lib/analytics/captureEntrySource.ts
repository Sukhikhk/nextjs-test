export type EntrySource = {
  source_channel: 'direct' | 'organic_search' | 'social' | 'email' | 'referral';
  referrer: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
};

const UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
] as const;

const ORGANIC_SEARCH_HOSTS = [/(^|\.)google\.[a-z.]+$/i, /(^|\.)bing\.com$/i, /(^|\.)duckduckgo\.com$/i];
const SOCIAL_HOSTS = [
  /(^|\.)twitter\.com$/i,
  /(^|\.)t\.co$/i,
  /(^|\.)linkedin\.com$/i,
  /(^|\.)facebook\.com$/i,
];

/**
 * Pure classifier: buckets a referrer + utm_medium into a channel.
 * - empty/absent referrer with no UTM medium → 'direct'
 * - utm_medium === 'email' → 'email'
 * - known search hosts → 'organic_search'
 * - known social hosts → 'social'
 * - any other non-empty referrer → 'referral'
 */
export function classifyReferrer(
  referrer: string,
  utmMedium: string | null,
): EntrySource['source_channel'] {
  if (utmMedium && utmMedium.trim().toLowerCase() === 'email') {
    return 'email';
  }

  const raw = (referrer || '').trim();
  if (!raw) {
    return 'direct';
  }

  let host = '';
  try {
    host = new URL(raw).hostname;
  } catch {
    // Referrer may already be a bare hostname.
    host = raw.replace(/^https?:\/\//i, '').split('/')[0];
  }

  if (ORGANIC_SEARCH_HOSTS.some((re) => re.test(host))) {
    return 'organic_search';
  }
  if (SOCIAL_HOSTS.some((re) => re.test(host))) {
    return 'social';
  }

  return 'referral';
}

/**
 * Pure extractor: pulls the five UTM keys out of a query string.
 */
export function readUtmParams(search: string): Record<string, string | null> {
  const params = new URLSearchParams(search || '');
  const out: Record<string, string | null> = {};
  for (const key of UTM_KEYS) {
    out[key] = params.get(key);
  }
  return out;
}

/**
 * Capture the visitor's entry source on first client-side load.
 *
 * - Always writes a per-session record to sessionStorage['session_source'].
 * - Writes a first-touch record to localStorage['entry_source'] only when absent.
 * - Strips UTM params from the visible URL via history.replaceState (only when present).
 * - SSR-safe: returns null when window is undefined.
 */
export function captureEntrySource(): EntrySource | null {
  if (typeof window === 'undefined') return null;

  const referrer =
    typeof document !== 'undefined' && document.referrer
      ? document.referrer
      : null;
  const search = window.location.search || '';
  const utm = readUtmParams(search);

  const source: EntrySource = {
    source_channel: classifyReferrer(referrer ?? '', utm.utm_medium),
    referrer,
    utm_source: utm.utm_source,
    utm_medium: utm.utm_medium,
    utm_campaign: utm.utm_campaign,
    utm_term: utm.utm_term,
    utm_content: utm.utm_content,
  };

  // Per-session record: always overwrite.
  try {
    window.sessionStorage.setItem('session_source', JSON.stringify(source));
  } catch {
    // Private mode / storage disabled — ignore.
  }

  // First-touch record: write only when absent.
  try {
    if (window.localStorage.getItem('entry_source') === null) {
      window.localStorage.setItem('entry_source', JSON.stringify(source));
    }
  } catch {
    // Private mode / storage disabled — ignore.
  }

  // Strip UTM params from the visible URL, only if any were present.
  const hasUtm = UTM_KEYS.some((key) => utm[key] !== null);
  if (hasUtm) {
    try {
      const url = new URL(window.location.href);
      for (const key of UTM_KEYS) {
        url.searchParams.delete(key);
      }
      const nextSearch = url.searchParams.toString();
      const nextUrl =
        url.pathname + (nextSearch ? `?${nextSearch}` : '') + url.hash;
      window.history.replaceState(window.history.state, '', nextUrl);
    } catch {
      // replaceState unavailable — ignore.
    }
  }

  return source;
}
