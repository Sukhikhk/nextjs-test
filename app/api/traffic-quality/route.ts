import { NextRequest, NextResponse } from "next/server";
import {
  getStore,
  getExcludedUserIds,
  listExclusions,
  setUserExcluded,
  getExclusionAudit,
  type ExclusionReason,
} from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Traffic-quality pipeline — Phase 1 (retroactive exclusion) analyst surface.
 *
 * This route is the reachable entry point for the exclusion service in
 * lib/store.ts. It lets an analyst review the parameterized exclusion list and
 * retroactively mark / un-mark user ids as non-organic. Exclusions are applied
 * by the query layer (see /api/metrics), never by deleting raw events, so they
 * are reversible and fully audited.
 *
 * TODO(Phase 2): real-time detection rules (sub-100ms inter-event intervals,
 *   >10x-median event-per-user ratio, bot user-agent signatures via a
 *   maintained blocklist added to package.json + lockfile).
 * TODO(Phase 3): a traffic-quality dashboard view consuming this data
 *   (per-user event ratios, session timing distributions, IP/UA anomaly scores).
 */

const VALID_REASONS: ExclusionReason[] = ["bot", "internal", "fraud", "other"];

function isExclusionReason(v: unknown): v is ExclusionReason {
  return typeof v === "string" && (VALID_REASONS as string[]).includes(v);
}

/**
 * GET /api/traffic-quality           → current exclusion list + audit trail
 * GET /api/traffic-quality?audit=1   → audit trail only
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);

  if (searchParams.get("audit") === "1") {
    return NextResponse.json({ audit: getExclusionAudit() });
  }

  return NextResponse.json({
    excludedUserIds: getExcludedUserIds(),
    exclusions: listExclusions(),
    audit: getExclusionAudit(),
  });
}

/**
 * POST /api/traffic-quality
 * Body: { userId: string, excluded?: boolean, reason?: ExclusionReason,
 *         note?: string, actor?: string }
 *
 * Retroactively marks (excluded defaults to true) or un-marks a user id as
 * non-organic. The change propagates to every derived metric that filters
 * through the exclusion list.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as
    | {
        userId?: unknown;
        excluded?: unknown;
        reason?: unknown;
        note?: unknown;
        actor?: unknown;
      }
    | null;

  const userId =
    typeof body?.userId === "string" ? body.userId.trim() : "";
  if (!userId) {
    return NextResponse.json(
      { error: "A non-empty userId is required." },
      { status: 400 }
    );
  }

  // Default action is to exclude; pass excluded:false to reinstate a user.
  const excluded = body?.excluded === undefined ? true : body.excluded === true;

  if (body?.reason !== undefined && !isExclusionReason(body.reason)) {
    return NextResponse.json(
      { error: `reason must be one of: ${VALID_REASONS.join(", ")}.` },
      { status: 400 }
    );
  }
  const reason = isExclusionReason(body?.reason) ? body.reason : undefined;
  const note = typeof body?.note === "string" ? body.note.trim() : undefined;
  const actor =
    typeof body?.actor === "string" && body.actor.trim()
      ? body.actor.trim()
      : "analyst";

  const record = setUserExcluded(userId, excluded, { reason, note, actor });

  return NextResponse.json({
    ok: true,
    record,
    excludedUserIds: getExcludedUserIds(),
  });
}

/**
 * DELETE /api/traffic-quality?userId=...  → reinstate a user (excluded = false).
 * A convenience alias for POST { excluded: false }, kept auditable.
 */
export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = (searchParams.get("userId") ?? "").trim();
  if (!userId) {
    return NextResponse.json(
      { error: "A non-empty userId query parameter is required." },
      { status: 400 }
    );
  }
  // Touch the store so the handler is unambiguously server-side/stateful.
  getStore();
  const record = setUserExcluded(userId, false, {
    actor: "analyst",
    note: "Reinstated via DELETE.",
  });
  return NextResponse.json({
    ok: true,
    record,
    excludedUserIds: getExcludedUserIds(),
  });
}
