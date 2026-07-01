"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Spinner } from "@/components/ui";
import { IconAlert, IconRefresh } from "@/components/icons";
import { cn, fmtDate } from "@/lib/utils";

type CheckStatus = "ok" | "warn" | "fail";

type CheckResult = {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  metrics: Record<string, number>;
};

type SnapshotParams = {
  rangeStart: string;
  rangeEnd: string;
  env: string;
  filters: Record<string, string | number | boolean>;
};

type HealthSnapshot = {
  at: string;
  status: CheckStatus;
  params: SnapshotParams;
  checks: CheckResult[];
  totals: { events: number; uniqueUsers: number; eventTypes: string[] };
};

const STATUS_META: Record<
  CheckStatus,
  { tone: "emerald" | "amber" | "rose"; label: string }
> = {
  ok: { tone: "emerald", label: "Healthy" },
  warn: { tone: "amber", label: "Degraded" },
  fail: { tone: "rose", label: "Unhealthy" },
};

/**
 * Pipeline health widget. Rendered BEFORE any behavioral analytics so that
 * viewers don't analyze corrupted data. When the pipeline is unhealthy, the
 * banner is prominent; when healthy it stays compact.
 */
export function PipelineHealthBanner({
  onStatus,
}: {
  onStatus?: (status: CheckStatus) => void;
}) {
  const [snapshot, setSnapshot] = useState<HealthSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/analytics/health");
      if (!res.ok) throw new Error("Request failed");
      const data = (await res.json()) as { snapshot: HealthSnapshot };
      setSnapshot(data.snapshot);
      onStatus?.(data.snapshot.status);
    } catch {
      setError("Could not load pipeline health.");
    } finally {
      setLoading(false);
    }
  }, [onStatus]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !snapshot) {
    return (
      <Card className="flex items-center gap-3 py-4">
        <Spinner className="h-5 w-5" />
        <span className="text-sm text-slate-500">Checking pipeline health…</span>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="flex items-center justify-between gap-3 border-amber-300 bg-amber-50 py-4">
        <span className="flex items-center gap-2 text-sm text-amber-900">
          <IconAlert className="h-5 w-5 shrink-0 text-amber-600" />
          {error} Analytics below may be based on unverified data.
        </span>
        <Button variant="secondary" size="sm" onClick={load}>
          <IconRefresh className="h-4 w-4" />
          Retry
        </Button>
      </Card>
    );
  }

  if (!snapshot) return null;

  const meta = STATUS_META[snapshot.status];
  const unhealthy = snapshot.status !== "ok";

  return (
    <Card
      className={cn(
        unhealthy && "border-rose-300 bg-rose-50",
        snapshot.status === "warn" && "border-amber-300 bg-amber-50"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {unhealthy && (
            <IconAlert
              className={cn(
                "h-5 w-5 shrink-0",
                snapshot.status === "fail" ? "text-rose-600" : "text-amber-600"
              )}
            />
          )}
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">
                Analytics pipeline
              </span>
              <Badge tone={meta.tone} dot>
                {meta.label}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {snapshot.totals.uniqueUsers} users · {snapshot.totals.events}{" "}
              events · {snapshot.params.env} · checked {fmtDate(snapshot.at)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((e) => !e)}
          >
            {expanded ? "Hide checks" : "View checks"}
          </Button>
          <Button variant="secondary" size="sm" onClick={load}>
            <IconRefresh className="h-4 w-4" />
            Recheck
          </Button>
        </div>
      </div>

      {unhealthy && !expanded && (
        <p className="mt-3 text-sm text-slate-700">
          One or more checks failed — review before trusting the analytics below.
        </p>
      )}

      {expanded && (
        <div className="mt-4 space-y-2">
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {snapshot.checks.map((c) => {
              const cm = STATUS_META[c.status];
              return (
                <li
                  key={c.id}
                  className="flex items-start justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-800">
                      {c.label}
                    </div>
                    <div className="text-xs text-slate-500">{c.detail}</div>
                  </div>
                  <Badge tone={cm.tone}>{cm.label}</Badge>
                </li>
              );
            })}
          </ul>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
            <span className="font-medium text-slate-600">Query params:</span>{" "}
            {fmtDate(snapshot.params.rangeStart)} →{" "}
            {fmtDate(snapshot.params.rangeEnd)} · env {snapshot.params.env} ·{" "}
            {Object.entries(snapshot.params.filters)
              .map(([k, v]) => `${k}=${v}`)
              .join(", ")}
          </div>
        </div>
      )}
    </Card>
  );
}
