'use client';

import { useEffect, useRef, useState } from 'react';
import { APDL } from '@apdl-oss/sdk';
import { Button } from '@/components/ui';
import { IconArrowRight } from '@/components/icons';
import { trackEvent } from '@/lib/analytics';

const FLAG_KEY = 'mid-page-cta-early-exit';

/**
 * Additive mid-page CTA for the `mid-page-cta-early-exit` experiment.
 *
 * Renders ONLY for users resolved into the exact `"treatment"` variant of the
 * flag; `control` and unresolved users get `null`, leaving the page unchanged.
 *
 * Flag resolution uses the APDL SDK's `getVariant` via `APDL.init()`, which is
 * an idempotent singleton keyed by the client key — it reuses the client that
 * `components/APDLInit.tsx` already initialized rather than opening a second
 * one (per APDL_SDK_JS.md). We pass the env config only because the installed
 * SDK's types require an argument.
 *
 * A one-time impression event is emitted when the card enters the viewport via
 * an IntersectionObserver, and a `cta_clicked` event fires on the button click
 * (without blocking navigation to the signup destination, so the downstream
 * `signup_started` event still fires for both variants).
 */
export default function MidPageCTA() {
  const [variant, setVariant] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const impressionFired = useRef(false);

  // Resolve the flag variant client-side via the APDL SDK.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const endpoint = process.env.NEXT_PUBLIC_APDL_URL;
    const clientKey = process.env.NEXT_PUBLIC_APDL_CLIENT_KEY;
    if (!endpoint || !clientKey) return;

    try {
      const apdl = APDL.init({ endpoint, auth: { clientKey } });
      const resolved = apdl.getVariant(FLAG_KEY);
      if (typeof resolved === 'string') {
        setVariant(resolved);
      }
    } catch (err) {
      console.warn('[MidPageCTA] flag resolution failed', err);
    }
  }, []);

  const isTreatment = variant === 'treatment';

  // One-time impression event once the card enters the viewport.
  useEffect(() => {
    if (!isTreatment) return;
    const el = cardRef.current;
    if (!el) return;

    const io = new IntersectionObserver(
      (entries) => {
        if (impressionFired.current) return;
        if (entries.some((e) => e.isIntersecting)) {
          impressionFired.current = true;
          io.disconnect();
          trackEvent('cta_impression', { location: 'mid_page_35pct' });
        }
      },
      { threshold: 0.4 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [isTreatment]);

  if (!isTreatment) return null;

  return (
    <section className="bg-white py-8 sm:py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div
          ref={cardRef}
          className="flex flex-col items-center gap-6 rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white px-6 py-10 text-center sm:flex-row sm:justify-between sm:px-10 sm:text-left"
        >
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
              Ready to get started?
            </h2>
            <p className="mt-2 text-base text-slate-600 sm:text-lg">
              Join thousands of users — free for 14 days
            </p>
          </div>
          <Button
            href="/demo"
            size="lg"
            className="shrink-0"
            onClick={() =>
              trackEvent('cta_clicked', { location: 'mid_page_35pct' })
            }
          >
            Start Free Trial
            <IconArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </section>
  );
}
