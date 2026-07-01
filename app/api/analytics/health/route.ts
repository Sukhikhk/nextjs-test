import { NextRequest, NextResponse } from "next/server";
import {
  getLatestHealthSnapshot,
  recordCanaryHeartbeat,
  runPipelineHealthCycle,
} from "@/lib/store";

/**
 * GET  /api/analytics/health
 *   Returns the latest pipeline-health snapshot (computing one on first call).
 *
 * POST /api/analytics/health
 *   Runs a health-check cycle. This is the hook a scheduler calls after every
 *   ingestion cycle. Optional body: { emitCanary?: boolean, env?: string }.
 *   When emitCanary is true, a synthetic heartbeat is recorded first so the
 *   canary check verifies end-to-end ingestion.
 */

export async function GET() {
  const snapshot = getLatestHealthSnapshot();
  return NextResponse.json({ snapshot });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as
    | { emitCanary?: unknown; env?: unknown }
    | null;

  const env = typeof body?.env === "string" ? body.env : "production";
  const emitCanary = body?.emitCanary === true;

  if (emitCanary) recordCanaryHeartbeat(env);

  const snapshot = runPipelineHealthCycle({ env });
  return NextResponse.json({ snapshot });
}
