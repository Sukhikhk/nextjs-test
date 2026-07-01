import { describe, it, expect } from "vitest";
import {
  runHealthCheck,
  excludeInternal,
  type AnalyticsEvent,
  type HealthSnapshot,
} from "@/lib/pipeline-health";

const NOW = Date.parse("2026-02-15T12:00:00.000Z");
const DAY = 86400000;

/** Build events for `count` distinct users, `daysAgo` in the past. */
function usersDaysAgo(
  count: number,
  daysAgo: number,
  event = "page_view",
  opts: Partial<AnalyticsEvent> = {}
): AnalyticsEvent[] {
  const at = new Date(NOW - daysAgo * DAY + 60_000).toISOString();
  return Array.from({ length: count }, (_, i) => ({
    event,
    userId: `u_${event}_${daysAgo}_${i}`,
    at,
    env: "production",
    internal: false,
    ...opts,
  }));
}

const opts = { now: NOW, env: "production", internalIds: new Set<string>() };

describe("pipeline health — unique users floor", () => {
  it("passes when weekly unique users are stable", () => {
    const events = [
      ...usersDaysAgo(20, 3), // this week
      ...usersDaysAgo(20, 10), // prior week
    ];
    const snap = runHealthCheck(events, {
      ...opts,
      thresholds: { userDropFloor: 0.5, minUniqueUsers: 5 },
    });
    const check = snap.checks.find((c) => c.id === "unique_users")!;
    expect(check.status).toBe("ok");
    expect(check.metrics.currentUnique).toBe(20);
    expect(check.metrics.priorUnique).toBe(20);
  });

  it("fails on a >50% week-over-week user drop", () => {
    const events = [
      ...usersDaysAgo(8, 3), // this week: 8
      ...usersDaysAgo(20, 10), // prior week: 20  => 60% drop
    ];
    const snap = runHealthCheck(events, {
      ...opts,
      thresholds: { userDropFloor: 0.5, minUniqueUsers: 5 },
    });
    const check = snap.checks.find((c) => c.id === "unique_users")!;
    expect(check.status).toBe("fail");
    expect(check.metrics.dropFraction).toBeGreaterThan(0.5);
    expect(snap.status).toBe("fail");
  });
});

describe("pipeline health — internal user filtering", () => {
  it("excludes internal users before evaluating thresholds", () => {
    const events = [
      ...usersDaysAgo(6, 3),
      ...usersDaysAgo(4, 3, "page_view", { internal: true }),
    ];
    const filtered = excludeInternal(events, new Set());
    expect(filtered).toHaveLength(6);

    const snap = runHealthCheck(events, opts);
    const check = snap.checks.find((c) => c.id === "unique_users")!;
    // Internal users must not inflate the count.
    expect(check.metrics.currentUnique).toBe(6);
  });

  it("honors the configured internal id exclusion list", () => {
    const events = [
      ...usersDaysAgo(3, 2),
      {
        event: "page_view",
        userId: "u_staff",
        at: new Date(NOW - 2 * DAY).toISOString(),
        env: "production",
      } as AnalyticsEvent,
    ];
    const snap = runHealthCheck(events, {
      ...opts,
      internalIds: new Set(["u_staff"]),
    });
    const check = snap.checks.find((c) => c.id === "unique_users")!;
    expect(check.metrics.currentUnique).toBe(3);
  });
});

describe("pipeline health — event type presence", () => {
  it("fails when a previously-seen event type disappears", () => {
    const prev: HealthSnapshot = {
      at: new Date(NOW - DAY).toISOString(),
      status: "ok",
      params: {
        rangeStart: "",
        rangeEnd: "",
        env: "production",
        filters: {},
      },
      checks: [],
      totals: {
        events: 0,
        uniqueUsers: 0,
        eventTypes: ["page_view", "demo_request"],
      },
    };
    // Only page_view present now; demo_request vanished.
    const events = usersDaysAgo(10, 2, "page_view");
    const snap = runHealthCheck(events, { ...opts, prevSnapshot: prev });
    const check = snap.checks.find((c) => c.id === "event_type_presence")!;
    expect(check.status).toBe("fail");
    expect(check.detail).toContain("demo_request");
  });

  it("passes when all known types are still present", () => {
    const prev: HealthSnapshot = {
      at: new Date(NOW - DAY).toISOString(),
      status: "ok",
      params: { rangeStart: "", rangeEnd: "", env: "production", filters: {} },
      checks: [],
      totals: { events: 0, uniqueUsers: 0, eventTypes: ["page_view"] },
    };
    const events = usersDaysAgo(10, 2, "page_view");
    const snap = runHealthCheck(events, { ...opts, prevSnapshot: prev });
    const check = snap.checks.find((c) => c.id === "event_type_presence")!;
    expect(check.status).toBe("ok");
  });
});

describe("pipeline health — fixed-window monotonicity", () => {
  it("fails when a fixed window loses events between snapshots", () => {
    // Previous-day fixed window.
    const events = usersDaysAgo(5, 1, "page_view");
    const prev: HealthSnapshot = {
      at: new Date(NOW - DAY).toISOString(),
      status: "ok",
      params: { rangeStart: "", rangeEnd: "", env: "production", filters: {} },
      checks: [
        {
          id: "event_monotonicity",
          label: "",
          status: "ok",
          detail: "",
          metrics: { fixedWindowCount: 10 },
        },
      ],
      totals: { events: 0, uniqueUsers: 0, eventTypes: [] },
    };
    const snap = runHealthCheck(events, { ...opts, prevSnapshot: prev });
    const check = snap.checks.find((c) => c.id === "event_monotonicity")!;
    expect(check.status).toBe("fail");
    expect(check.metrics.previousFixedWindowCount).toBe(10);
  });
});

describe("pipeline health — canary + stamped params", () => {
  it("fails the canary when no heartbeat is present", () => {
    const events = usersDaysAgo(10, 1);
    const snap = runHealthCheck(events, opts);
    const check = snap.checks.find((c) => c.id === "canary")!;
    expect(check.status).toBe("fail");
  });

  it("passes the canary when a recent heartbeat exists", () => {
    const events = [
      ...usersDaysAgo(10, 1),
      {
        event: "pipeline_heartbeat",
        userId: "u_canary",
        at: new Date(NOW - 60_000).toISOString(),
        env: "production",
        internal: true,
      } as AnalyticsEvent,
    ];
    const snap = runHealthCheck(events, opts);
    const check = snap.checks.find((c) => c.id === "canary")!;
    expect(check.status).toBe("ok");
  });

  it("stamps query params (range, env, filters) on every snapshot", () => {
    const snap = runHealthCheck(usersDaysAgo(10, 1), opts);
    expect(snap.params.env).toBe("production");
    expect(snap.params.rangeStart).toBeTruthy();
    expect(snap.params.rangeEnd).toBeTruthy();
    expect(snap.params.filters.excludeInternal).toBe(true);
  });
});
