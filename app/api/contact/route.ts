import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const company = typeof body?.company === "string" ? body.company.trim() : "";
  const topic = typeof body?.topic === "string" ? body.topic.trim() : "general";
  const message = typeof body?.message === "string" ? body.message.trim() : "";

  if (!name || !message) {
    return NextResponse.json(
      { error: "Name and message are required." },
      { status: 400 }
    );
  }
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json(
      { error: "A valid email address is required." },
      { status: 400 }
    );
  }

  const store = getStore();
  const id = `MSG-${++store.counters.contact}`;
  const receivedAt = new Date().toISOString();
  store.contactMessages.push({
    id,
    name,
    email,
    company,
    topic,
    message,
    receivedAt,
    utm_source: str(body?.utm_source),
    utm_medium: str(body?.utm_medium),
    utm_campaign: str(body?.utm_campaign),
    utm_term: str(body?.utm_term),
    utm_content: str(body?.utm_content),
    referrer: str(body?.referrer),
    landing_page: str(body?.landing_page),
  });

  return NextResponse.json({ ok: true, id, receivedAt });
}
