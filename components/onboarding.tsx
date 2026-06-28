"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button } from "@/components/ui";
import {
  fmtMoney,
  emitOnboardingEvent,
  isFirstVisit,
  markOnboardingSeen,
} from "@/lib/utils";
import { IconArrowRight, IconCheck, IconGlobe } from "@/components/icons";

/* ---------------------------------------------------------------------------
 * First-visit onboarding flow.
 *
 * Goals (per spec):
 *   1. Communicate the core value prop above the fold immediately.
 *   2. Guide the user through a single "aha moment" action before they exit.
 *   3. End with a concrete reason-to-return (email capture + next-step hook).
 *
 * Design notes:
 *   - Non-blocking: a clear "Skip" path is always available so high-intent
 *     users are never trapped. Skipping emits `onboarding_skipped`.
 *   - First-visit detection uses a persistent first-party cookie (see
 *     lib/utils -> isFirstVisit / markOnboardingSeen), NOT sessionStorage, so
 *     returning users are not re-onboarded across sessions.
 *   - The "aha moment" here is locking a live FX rate — the minimum
 *     interaction that demonstrates the product's headline promise. This is
 *     intentionally swappable: once Phase-1 qualitative research with the
 *     June 22 cohort concludes, redefine AHA_MOMENT below and re-instrument.
 * ------------------------------------------------------------------------- */

/** Phase-1 research output plugs in here. Keep the event name stable. */
const AHA_MOMENT = {
  /** EUR -> USD demo rate; mirrors the hero's advertised capability. */
  pair: "EUR → USD",
  baseRate: 1.0842,
  amount: 25000,
} as const;

type Step = "value" | "aha" | "return";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Onboarding() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("value");

  // Aha-moment interaction state.
  const [locking, setLocking] = useState(false);
  const [lockedRate, setLockedRate] = useState<number | null>(null);

  // Reason-to-return state.
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);

  // First-visit detection runs once on mount. Marking "seen" immediately means
  // the overlay shows at most once per device, even if the user reloads.
  useEffect(() => {
    if (!isFirstVisit()) return;
    markOnboardingSeen();
    setOpen(true);
    emitOnboardingEvent("onboarding_started", { entry: "marketing" });
  }, []);

  const finish = useCallback(
    (reason: "completed" | "skipped", props: Record<string, unknown> = {}) => {
      emitOnboardingEvent(
        reason === "completed" ? "onboarding_completed" : "onboarding_skipped",
        { lastStep: step, ...props }
      );
      setOpen(false);
    },
    [step]
  );

  // Close on Escape == skip (non-blocking guarantee).
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") finish("skipped", { via: "escape" });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, finish]);

  if (!open) return null;

  function lockRate() {
    if (locking || lockedRate !== null) return;
    setLocking(true);
    // Simulate a live quote settling, then "lock" it.
    window.setTimeout(() => {
      const jitter = 1 + (Math.random() - 0.5) * 0.0015;
      const rate = Math.round(AHA_MOMENT.baseRate * jitter * 10000) / 10000;
      setLockedRate(rate);
      setLocking(false);
      // The single aha-moment milestone — instrument it precisely.
      emitOnboardingEvent("aha_moment_reached", {
        action: "fx_rate_lock",
        pair: AHA_MOMENT.pair,
        rate,
        amount: AHA_MOMENT.amount,
      });
    }, 900);
  }

  function submitEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!EMAIL_RE.test(email.trim())) {
      setEmailError("Enter a valid email address.");
      return;
    }
    setEmailError(null);
    setSubmitted(true);
    // Best-effort newsletter capture; the funnel completion is what we gate on.
    try {
      void fetch("/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
        keepalive: true,
      });
    } catch {
      /* capture is best-effort */
    }
    finish("completed", { emailCaptured: true });
  }

  const converted =
    lockedRate !== null ? AHA_MOMENT.amount * lockedRate : null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/60 p-4 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      onMouseDown={(e) => {
        // Click outside == skip (non-blocking).
        if (e.target === e.currentTarget) finish("skipped", { via: "backdrop" });
      }}
    >
      <div
        ref={dialogRef}
        className="relative w-full max-w-lg overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-slate-900/5 animate-fade-up"
      >
        {/* Progress + skip header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {(["value", "aha", "return"] as Step[]).map((s, i) => {
              const order: Step[] = ["value", "aha", "return"];
              const active = order.indexOf(step) >= i;
              return (
                <span
                  key={s}
                  className={
                    "h-1.5 rounded-full transition-all " +
                    (active ? "w-7 bg-emerald-600" : "w-2 bg-slate-200")
                  }
                />
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => finish("skipped", { via: "skip_button" })}
            className="cursor-pointer text-sm font-medium text-slate-500 transition hover:text-slate-800"
          >
            Skip
          </button>
        </div>

        <div className="px-6 py-7 sm:px-8">
          {/* ----------------------------- Step 1 ----------------------------- */}
          {step === "value" && (
            <div>
              <Badge tone="emerald" dot>
                Welcome to Keelstone
              </Badge>
              <h2
                id="onboarding-title"
                className="mt-4 text-2xl font-semibold tracking-tight text-slate-900"
              >
                Payments, treasury, and spend — one platform, one balance.
              </h2>
              <p className="mt-3 text-slate-600">
                Move money to 140+ countries at mid-market FX, with the rate
                locked before you commit. Let&apos;s prove it in ten seconds.
              </p>
              <div className="mt-6 flex items-center gap-3">
                <Button onClick={() => setStep("aha")} size="lg">
                  Show me
                  <IconArrowRight className="h-4 w-4" />
                </Button>
                <button
                  type="button"
                  onClick={() => finish("skipped", { via: "value_skip" })}
                  className="cursor-pointer text-sm font-medium text-slate-500 transition hover:text-slate-800"
                >
                  I&apos;ll explore on my own
                </button>
              </div>
            </div>
          )}

          {/* ----------------------------- Step 2 ----------------------------- */}
          {step === "aha" && (
            <div>
              <h2
                id="onboarding-title"
                className="text-2xl font-semibold tracking-tight text-slate-900"
              >
                Lock a live FX rate
              </h2>
              <p className="mt-3 text-slate-600">
                Here&apos;s a real-time quote to convert{" "}
                <span className="font-medium text-slate-900">
                  {fmtMoney(AHA_MOMENT.amount, "EUR")}
                </span>{" "}
                into US dollars. Lock it to see exactly what lands.
              </p>

              <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-500/15">
                      <IconGlobe className="h-4 w-4 text-sky-600" />
                    </span>
                    <span className="text-sm font-semibold text-slate-900">
                      {AHA_MOMENT.pair}
                    </span>
                  </div>
                  {lockedRate !== null ? (
                    <Badge tone="emerald" dot>
                      Rate locked
                    </Badge>
                  ) : (
                    <Badge tone="blue" dot>
                      Live
                    </Badge>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-slate-500">You send</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900">
                      {fmtMoney(AHA_MOMENT.amount, "EUR")}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">They receive</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900">
                      {converted !== null ? fmtMoney(converted, "USD") : "—"}
                    </p>
                  </div>
                </div>

                <p className="mt-3 text-xs tabular-nums text-slate-500">
                  {lockedRate !== null
                    ? `Locked at 1 EUR = ${lockedRate.toFixed(4)} USD · held for 60 seconds`
                    : `Indicative 1 EUR ≈ ${AHA_MOMENT.baseRate.toFixed(4)} USD`}
                </p>
              </div>

              <div className="mt-6 flex items-center gap-3">
                {lockedRate === null ? (
                  <Button onClick={lockRate} size="lg" disabled={locking}>
                    {locking ? "Locking rate…" : "Lock this rate"}
                    {!locking && <IconCheck className="h-4 w-4" />}
                  </Button>
                ) : (
                  <Button onClick={() => setStep("return")} size="lg">
                    Continue
                    <IconArrowRight className="h-4 w-4" />
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => finish("skipped", { via: "aha_skip" })}
                  className="cursor-pointer text-sm font-medium text-slate-500 transition hover:text-slate-800"
                >
                  Skip
                </button>
              </div>
            </div>
          )}

          {/* ----------------------------- Step 3 ----------------------------- */}
          {step === "return" && (
            <div>
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100">
                <IconCheck className="h-5 w-5 text-emerald-700" />
              </span>
              <h2
                id="onboarding-title"
                className="mt-4 text-2xl font-semibold tracking-tight text-slate-900"
              >
                That&apos;s the whole idea.
              </h2>
              <p className="mt-3 text-slate-600">
                You just locked a rate the way your team will lock thousands.
                Tell us where to send your sandbox link — we&apos;ll include a
                guided first payment you can run with test funds.
              </p>

              {submitted ? (
                <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                  Sent. Check your inbox for your sandbox link and the guided
                  first-payment walkthrough.
                </div>
              ) : (
                <form onSubmit={submitEmail} className="mt-6">
                  <label
                    htmlFor="onboarding-email"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Work email
                  </label>
                  <div className="mt-2 flex flex-col gap-3 sm:flex-row">
                    <input
                      id="onboarding-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@company.com"
                      autoComplete="email"
                      className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                    />
                    <Button type="submit" size="lg">
                      Send my link
                    </Button>
                  </div>
                  {emailError && (
                    <p className="mt-2 text-sm text-rose-600">{emailError}</p>
                  )}
                  <button
                    type="button"
                    onClick={() => finish("completed", { emailCaptured: false })}
                    className="mt-4 cursor-pointer text-sm font-medium text-slate-500 transition hover:text-slate-800"
                  >
                    Maybe later — take me to the site
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
