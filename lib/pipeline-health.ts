// Lightweight analytics pipeline health monitoring.
//
// This module is intentionally PURE and side-effect free: it takes a set of
// analytics events + prior snapshots and produces a health report. The store
// (lib/store.ts) owns persistence and the alert sink; the API route drives the
// "run after every ingestion cycle" cadence.
//
// GATED DEPENDENCIES (see task proposal) — deliberately left as seams:
//   1. Internal/test user exclusion list — sourced from config below. The
//      canonical list is a prerequisite; until it lands, INTERNAL_USER_IDS is a
//      configurable placeholder read from env. The filter is ALWAYS applied
//      before thresholds are evaluated (technical requirement).
//   2. Real alerting (Slack/PagerDuty) — the sink is an injectable function;
//      the default logs. We do NOT fabricate a webhook URL.
//   3. "Pipeline currently broken" resolution — out of scope for this module;
//      the monitor simply reports status. A canary/heartbeat check is included
//      so an end-to-end break is detectable.

export type AnalyticsEvent = {
  /** Event name, e.g. "page_view", "hero_cta_click". */
  event: string;
  /** Resolved/canonical user id (post identity-resolution). */
  userId: string;
  /** ISO timestamp. */
  at: string;
  /** Environment tag, e.g. "production" | "staging". */
  env: string;
  /** True for internal/test/synthetic traffic (incl. canary heartbeat). */
  internal?: boolean;
};

/** Query parameters stamped on every snapshot for apples-to-apples diffing. */
export type SnapshotParams = {
  /** Inclusive ISO start of the query window. */
  rangeStart: string;
  /** Exclusive ISO end of the query window. */
  rangeEnd: string;
  /** Environment the snapshot was computed against. */
  env: string;
  /** Applied filters (e.g. { excludeInternal: true }). */
  filters: Record<string, string | number | boolean>;
};

export type CheckStatus = "ok" | "warn" | "fail";

export type CheckResult = {
  id: "unique_users" | "event_monotonicity" | "event_type_presence" | "canary";
  label: string;
  status: CheckStatus;
  detail: string;
  /** Machine-readable numbers for diffing (absolute + relative). */
  metrics: Record<string, number>;
};

export type HealthSnapshot = {
  at: string;
  status: CheckStatus;
  params: SnapshotParams;
  checks: CheckResult[];
  /** Absolute counts persisted to distinguish window-aging from real failure. */
  totals: {
    events: number;
    uniqueUsers: number;
    eventTypes: string[];
  };
};

export type HealthThresholds = {
  /**
   * Alert if 7-day unique users drop by more than this fraction week over week.
   * 0.5 => alert on a >50% WoW drop. Configurable without a code deploy.
   */
  userDropFloor: number;
  /** Minimum absolute unique users below which we always warn. */
  minUniqueUsers: number;
};

export const DEFAULT_THRESHOLDS: HealthThresholds = {
  userDropFloor: numFromEnv("ANALYTICS_USER_DROP_FLOOR", 0.5),
  minUniqueUsers: numFromEnv("ANALYTICS_MIN_UNIQUE_USERS", 5),
};

function numFromEnv(key: string, fallback: number): number {
  const raw = typeof process !== "undefined" ? process.env?.[key] : undefined;
  const n = raw == null ? NaN : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Internal/test user ids to exclude BEFORE evaluating thresholds.
 * TODO(gated): replace with the canonical internal-user exclusion list once it
 * exists. Sourced from ANALYTICS_INTERNAL_USER_IDS (comma-separated) for now.
 */
export function internalUserIds(): Set<string> {
  const raw =
    (typeof process !== "undefined" &&
      process.env?.ANALYTICS_INTERNAL_USER_IDS) ||
    "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

const DAY_MS = 86400000;

function inWindow(ev: AnalyticsEvent, startMs: number, endMs: number): boolean {
  const t = new Date(ev.at).getTime();
  return t >= startMs && t < endMs;
}

/**
 * Apply the internal/test filter. Runs before ANY threshold evaluation so that
 * synthetic/internal traffic can't mask a real drop (avoids false negatives).
 */
export function excludeInternal(
  events: AnalyticsEvent[],
  internalIds: Set<string>
): AnalyticsEvent[] {
  return events.filter((e) => !e.internal && !internalIds.has(e.userId));
}

function uniqueUsers(events: AnalyticsEvent[]): number {
  return new Set(events.map((e) => e.userId)).size;
}

/** Rolling 7-day unique users with a week-over-week floor alert. */
function checkUniqueUsers(
  events: AnalyticsEvent[],
  nowMs: number,
  thresholds: HealthThresholds
): CheckResult {
  const thisWeek = events.filter((e) => inWindow(e, nowMs - 7 * DAY_MS, nowMs));
  const priorWeek = events.filter((e) =>
    inWindow(e, nowMs - 14 * DAY_MS, nowMs - 7 * DAY_MS)
  );
  const current = uniqueUsers(thisWeek);
  const prior = uniqueUsers(priorWeek);

  // Relative drop; guard against divide-by-zero (no prior baseline -> 0 drop).
  const drop = prior > 0 ? (prior - current) / prior : 0;

  let status: CheckStatus = "ok";
  let detail = `7-day unique users: ${current} (prior week ${prior}).`;

  if (current < thresholds.minUniqueUsers) {
    status = "warn";
    detail = `Only ${current} unique users in the last 7 days (min ${thresholds.minUniqueUsers}).`;
  }
  if (drop > thresholds.userDropFloor) {
    status = "fail";
    detail = `Unique users dropped ${(drop * 100).toFixed(
      0
    )}% WoW (${prior} → ${current}), exceeding the ${(
      thresholds.userDropFloor * 100
    ).toFixed(0)}% floor.`;
  }

  return {
    id: "unique_users",
    label: "Rolling 7-day unique users",
    status,
    detail,
    metrics: {
      currentUnique: current, // absolute
      priorUnique: prior, // absolute
      dropFraction: Math.round(drop * 1000) / 1000, // relative
    },
  };
}

/**
 * Event-count monotonicity for a FIXED window. A stable historical window
 * (yesterday, fully elapsed) should never lose events between snapshots. A drop
 * in a fixed window ⇒ data loss/corruption, not window aging.
 */
function checkMonotonicity(
  events: AnalyticsEvent[],
  nowMs: number,
  prevSnapshot: HealthSnapshot | null
): CheckResult {
  // Fixed window = the fully-elapsed previous UTC day.
  const endMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const startMs = endMs - DAY_MS;
  const fixedCount = events.filter((e) => inWindow(e, startMs, endMs)).length;
  const prevCount =
    prevSnapshot?.checks.find((c) => c.id === "event_monotonicity")?.metrics
      ?.fixedWindowCount ?? fixedCount;

  let status: CheckStatus = "ok";
  let detail = `Fixed-window (prev day) event count: ${fixedCount}.`;
  if (fixedCount < prevCount) {
    status = "fail";
    detail = `Fixed-window event count went backwards: ${prevCount} → ${fixedCount}. Possible data loss.`;
  }

  return {
    id: "event_monotonicity",
    label: "Event count monotonicity (fixed window)",
    status,
    detail,
    metrics: {
      fixedWindowCount: fixedCount,
      previousFixedWindowCount: prevCount,
    },
  };
}

/** Alert if previously-observed event types disappear entirely. */
function checkEventTypePresence(
  events: AnalyticsEvent[],
  prevSnapshot: HealthSnapshot | null
): CheckResult {
  const current = new Set(events.map((e) => e.event));
  const previous = new Set(prevSnapshot?.totals.eventTypes ?? []);
  const missing = [...previous].filter((t) => !current.has(t));

  const status: CheckStatus = missing.length > 0 ? "fail" : "ok";
  const detail =
    missing.length > 0
      ? `Event types disappeared: ${missing.join(", ")}.`
      : `All ${current.size} known event types present.`;

  return {
    id: "event_type_presence",
    label: "Event type presence",
    status,
    detail,
    metrics: {
      currentTypeCount: current.size,
      previousTypeCount: previous.size,
      missingCount: missing.length,
    },
  };
}

/**
 * Canary/heartbeat: confirm a synthetic internal event was received within the
 * last cycle window — proves the pipeline is processing end-to-end. Uses the
 * UNFILTERED events (heartbeat is internal by design).
 */
function checkCanary(
  allEvents: AnalyticsEvent[],
  nowMs: number,
  windowMs: number
): CheckResult {
  const recentHeartbeat = allEvents.some(
    (e) =>
      e.event === "pipeline_heartbeat" &&
      inWindow(e, nowMs - windowMs, nowMs + 1)
  );
  return {
    id: "canary",
    label: "Canary heartbeat",
    status: recentHeartbeat ? "ok" : "fail",
    detail: recentHeartbeat
      ? "Synthetic heartbeat observed in the latest window."
      : "No heartbeat observed — pipeline may not be ingesting events.",
    metrics: { heartbeatSeen: recentHeartbeat ? 1 : 0 },
  };
}

function worst(a: CheckStatus, b: CheckStatus): CheckStatus {
  const order: CheckStatus[] = ["ok", "warn", "fail"];
  return order.indexOf(a) >= order.indexOf(b) ? a : b;
}

export type RunHealthOptions = {
  now?: number;
  env?: string;
  thresholds?: HealthThresholds;
  prevSnapshot?: HealthSnapshot | null;
  internalIds?: Set<string>;
  /** Canary lookback window in ms (defaults to 25h to tolerate cadence jitter). */
  canaryWindowMs?: number;
};

/**
 * Compute a full health snapshot from a raw event log. Pure — the caller
 * persists the result and fires alerts.
 */
export function runHealthCheck(
  allEvents: AnalyticsEvent[],
  opts: RunHealthOptions = {}
): HealthSnapshot {
  const now = opts.now ?? Date.now();
  const env = opts.env ?? "production";
  const thresholds = opts.thresholds ?? DEFAULT_THRESHOLDS;
  const internalIds = opts.internalIds ?? internalUserIds();
  const canaryWindowMs = opts.canaryWindowMs ?? 25 * 60 * 60 * 1000;
  const prev = opts.prevSnapshot ?? null;

  // Scope to environment first, then strip internal/test traffic BEFORE
  // evaluating any threshold (required to avoid false negatives).
  const envEvents = allEvents.filter((e) => e.env === env);
  const filtered = excludeInternal(envEvents, internalIds);

  const checks: CheckResult[] = [
    checkUniqueUsers(filtered, now, thresholds),
    checkMonotonicity(filtered, now, prev),
    checkEventTypePresence(filtered, prev),
    // Canary uses env-scoped but UNfiltered events (heartbeat is internal).
    checkCanary(envEvents, now, canaryWindowMs),
  ];

  const status = checks.reduce<CheckStatus>((s, c) => worst(s, c.status), "ok");

  const params: SnapshotParams = {
    rangeStart: new Date(now - 14 * DAY_MS).toISOString(),
    rangeEnd: new Date(now).toISOString(),
    env,
    filters: {
      excludeInternal: true,
      internalIdCount: internalIds.size,
      userDropFloor: thresholds.userDropFloor,
    },
  };

  return {
    at: new Date(now).toISOString(),
    status,
    params,
    checks,
    totals: {
      events: filtered.length,
      uniqueUsers: uniqueUsers(filtered),
      eventTypes: [...new Set(filtered.map((e) => e.event))].sort(),
    },
  };
}

/**
 * Alert sink seam. TODO(gated): wire to the real Slack webhook / PagerDuty
 * integration once provisioned. We intentionally do NOT invent a URL here.
 */
export type AlertSink = (snapshot: HealthSnapshot) => void;

export const defaultAlertSink: AlertSink = (snapshot) => {
  if (snapshot.status === "fail") {
    const failing = snapshot.checks
      .filter((c) => c.status === "fail")
      .map((c) => c.label)
      .join(", ");
    // eslint-disable-next-line no-console
    console.error(
      `[pipeline-health] ALERT (${snapshot.status}): ${failing} @ ${snapshot.at}`
    );
  }
};
