import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const company = typeof body?.company === "string" ? body.company.trim() : "";
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const teamSize = typeof body?.teamSize === "string" || typeof body?.teamSize === "number" ? String(body.teamSize) : "";
  const products = Array.isArray(body?.products)
    ? body.products.filter((p: unknown) => typeof p === "string")
    : [];
  const notes = typeof body?.notes === "string" ? body.notes.trim() : "";

  if (!company || !name) {
    return NextResponse.json(
      { error: "Company and contact name are required." },
      { status: 400 }
    );
  }
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json(
      { error: "A valid work email is required." },
      { status: 400 }
    );
  }

  const store = getStore();
  const reference = `DEMO-${++store.counters.demo}`;
  store.demoRequests.push({
    reference,
    company,
    name,
    email,
    teamSize,
    products,
    notes,
    receivedAt: new Date().toISOString(),
    utm_source: str(body?.utm_source),
    utm_medium: str(body?.utm_medium),
    utm_campaign: str(body?.utm_campaign),
    utm_term: str(body?.utm_term),
    utm_content: str(body?.utm_content),
    referrer: str(body?.referrer),
    landing_page: str(body?.landing_page),
  });

  return NextResponse.json({ ok: true, reference });
}
