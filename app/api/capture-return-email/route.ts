import { NextRequest, NextResponse } from "next/server";
import { appendFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const pagePath =
    typeof body?.page_path === "string" ? body.page_path.trim() : "";
  const entrySource =
    typeof body?.entry_source === "string" ? body.entry_source.trim() : "direct";

  if (!EMAIL_RE.test(email)) {
    return NextResponse.json(
      { error: "A valid email address is required." },
      { status: 400 }
    );
  }

  const record = {
    email,
    page_path: pagePath,
    entry_source: entrySource || "direct",
    ts: new Date().toISOString(),
  };

  // Always observable regardless of filesystem writability.
  console.info("[capture-return-email]", record);

  // Best-effort persistence to a writable temp path. Never 500 on a
  // read-only / serverless filesystem.
  try {
    appendFileSync(
      join(tmpdir(), "return-emails.jsonl"),
      JSON.stringify(record) + "\n",
      "utf8"
    );
  } catch (err) {
    console.warn("[capture-return-email] persistence skipped", err);
  }

  return NextResponse.json({ ok: true });
}
