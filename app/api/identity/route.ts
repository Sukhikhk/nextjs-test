import { NextRequest, NextResponse } from "next/server";
import {
  recordIdentitySignal,
  resolveUserId,
  runIdentityStitchJob,
  eraseIdentity,
} from "@/lib/store";
import {
  IDENTITY_COOKIE,
  IDENTITY_COOKIE_TTL_DAYS,
  CONSENT_COOKIE,
  deviceFingerprint,
  newAnonId,
} from "@/lib/utils";

export const runtime = "nodejs";

function consentGranted(req: NextRequest, bodyConsent?: unknown): boolean {
  if (bodyConsent === true) return true;
  return req.cookies.get(CONSENT_COOKIE)?.value === "granted";
}

/**
 * Phase 1 + Phase 3 entry point.
 * Reads (or assigns) the persistent first-party anon id, records identity
 * signals, runs incremental stitching, and returns the canonical
 * resolved_user_id. Sets the cookie server-side so it survives ITP capping.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as
    | {
        authUserId?: unknown;
        fingerprint?: unknown;
        consent?: unknown;
        anonId?: unknown;
      }
    | null;

  if (!consentGranted(req, body?.consent)) {
    // No consent → ephemeral, non-persisted identity. Nothing is stitched.
    return NextResponse.json(
      { resolved_user_id: null, anon_id: null, consent: false },
      { status: 200 }
    );
  }

  // Priority 2: persistent first-party cookie. Reuse if present, else mint one.
  const existing =
    (typeof body?.anonId === "string" && body.anonId) ||
    req.cookies.get(IDENTITY_COOKIE)?.value ||
    "";
  const anonId = existing || newAnonId();

  // Priority 1: authenticated identity from the active session, if any.
  const authUserId =
    typeof body?.authUserId === "string" && body.authUserId
      ? body.authUserId
      : undefined;

  // Priority 3: coarse device fingerprint (server-derived fallback signal).
  const headerFp = deviceFingerprint({
    userAgent: req.headers.get("user-agent") ?? "",
    language: req.headers.get("accept-language") ?? "",
  });
  const fingerprint =
    typeof body?.fingerprint === "string" && body.fingerprint
      ? body.fingerprint
      : headerFp;

  const resolved = recordIdentitySignal({ anonId, authUserId, fingerprint });

  const res = NextResponse.json({
    resolved_user_id: resolved.resolvedUserId,
    anon_id: resolved.anonId,
    consent: true,
  });

  // Server-set first-party cookie with 365-day TTL (Phase 1).
  res.cookies.set(IDENTITY_COOKIE, anonId, {
    path: "/",
    maxAge: IDENTITY_COOKIE_TTL_DAYS * 86400,
    sameSite: "lax",
    httpOnly: false, // readable by the analytics SDK for distinctId continuity
  });

  return res;
}

/**
 * Phase 3 resolution endpoint and Phase 2 job trigger.
 *   GET /api/identity            → resolve the caller's cookie anon id
 *   GET /api/identity?anonId=... → resolve a specific anon id
 *   GET /api/identity?stitch=1   → run the retroactive stitch job
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);

  if (searchParams.get("stitch") === "1") {
    const merges = runIdentityStitchJob();
    return NextResponse.json({ ok: true, merges });
  }

  const anonId =
    searchParams.get("anonId") ?? req.cookies.get(IDENTITY_COOKIE)?.value ?? "";
  if (!anonId) {
    return NextResponse.json(
      { resolved_user_id: null, anon_id: null },
      { status: 200 }
    );
  }
  return NextResponse.json({
    resolved_user_id: resolveUserId(anonId),
    anon_id: anonId,
  });
}

/**
 * GDPR/CCPA right-to-erasure. Removes the resolved cluster and clears the
 * persistent cookie.
 */
export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const anonId =
    searchParams.get("anonId") ?? req.cookies.get(IDENTITY_COOKIE)?.value ?? "";
  const removed = anonId ? eraseIdentity(anonId) : 0;

  const res = NextResponse.json({ ok: true, removed });
  res.cookies.set(IDENTITY_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
