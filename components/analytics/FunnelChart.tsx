"use client";

import { Badge } from "@/components/ui";
import { IconAlert } from "@/components/icons";
import { cn } from "@/lib/utils";
import {
  computeFunnelSteps,
  type FunnelStepInput,
} from "@/lib/analytics/funnelUtils";

// Seeded real event counts (see brief). These replace the fabricated
// 100%/count=1 figures produced by the still-broken server-side funnel query.
const DEFAULT_STEPS: FunnelStepInput[] = [
  { name: "page", uniqueUsers: 18 },
  { name: "$click", uniqueUsers: 5 },
  { name: "$scroll_depth", uniqueUsers: 8 },
  { name: "$form_submit", uniqueUsers: 2 },
];

function pct(rate: number) {
  return `${(rate * 100).toFixed(1)}%`;
}

export default function FunnelChart({
  steps = DEFAULT_STEPS,
}: {
  steps?: FunnelStepInput[];
}) {
  const computed = computeFunnelSteps(steps);
  const hasArtifact = computed.some((s) => s.isArtifact);

  return (
    <div>
      {hasArtifact && (
        <div className="mb-4 flex gap-3 rounded-xl border border-amber-300/70 bg-amber-50 p-4">
          <IconAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <p className="text-sm leading-relaxed text-amber-900">
            <span className="font-semibold">Possible broken-query artifact. </span>
            One or more steps show a single unique user with a 100%
            step-over-step conversion — the count=1 signature of the broken
            funnel query. Treat these figures as unreliable until the
            server-side query is fixed.
          </p>
        </div>
      )}

      {computed.length === 0 ? (
        <p className="text-sm text-slate-500">No funnel data available.</p>
      ) : (
        <ul className="space-y-4">
          {computed.map((step, i) => (
            <li key={`${step.name}-${i}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-900">
                    {step.name}
                  </span>
                  {step.isArtifact && <Badge tone="amber">artifact</Badge>}
                </span>
                <span className="flex items-center gap-3 text-xs text-slate-500">
                  <span className="tabular-nums">
                    <span className="font-semibold text-slate-900">
                      {step.uniqueUsers}
                    </span>{" "}
                    users
                  </span>
                  <span className="tabular-nums">
                    step {pct(step.conversionRate)}
                  </span>
                  <span className="tabular-nums">
                    overall {pct(step.overallRate)}
                  </span>
                </span>
              </div>

              <div className="mt-1.5 h-7 w-full overflow-hidden rounded-md bg-slate-100">
                <div
                  className={cn(
                    "flex h-full min-w-[2px] items-center rounded-md transition-all",
                    step.isArtifact ? "bg-amber-400" : "bg-emerald-500"
                  )}
                  style={{ width: `${step.overallRate * 100}%` }}
                  role="img"
                  aria-label={`${step.name}: ${step.uniqueUsers} users, ${pct(
                    step.overallRate
                  )} of the first step`}
                />
              </div>

              {i > 0 && step.dropOffCount > 0 && (
                <p className="mt-1 text-xs text-rose-600">
                  −{step.dropOffCount} dropped from previous step
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
