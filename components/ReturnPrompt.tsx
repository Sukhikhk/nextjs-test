'use client';

import { useState } from 'react';
import { trackEvent } from '@/lib/analytics';

type Props = {
  isVisible: boolean;
  onDismiss: () => void;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mobi|Android|iPhone|iPod|iPad|Tablet/i.test(navigator.userAgent || '');
}

export default function ReturnPrompt({ isVisible, onDismiss }: Props) {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>(
    'idle'
  );
  const [message, setMessage] = useState('');

  if (!isVisible) return null;

  async function handleBookmark() {
    const url = typeof window !== 'undefined' ? window.location.href : '';

    trackEvent('bookmark_prompted', {
      page_path:
        typeof window !== 'undefined' ? window.location.pathname : '',
      method: isMobile() ? 'mobile' : 'desktop',
    });

    if (isMobile() && typeof navigator !== 'undefined' && 'share' in navigator) {
      try {
        await (navigator as Navigator & {
          share: (data: { title?: string; url?: string }) => Promise<void>;
        }).share({ title: document.title, url });
        return;
      } catch {
        /* user cancelled or share failed — fall through to copy path */
      }
    }

    if (
      isMobile() &&
      typeof navigator !== 'undefined' &&
      navigator.clipboard?.writeText
    ) {
      try {
        await navigator.clipboard.writeText(url);
        window.alert(`Link copied — save it to return later:\n\n${url}`);
        return;
      } catch {
        /* fall through to alert */
      }
    }

    // Desktop (and fallback): cross-browser bookmark instructions.
    window.alert(
      'To bookmark this page:\n\n' +
        '• Windows: press Ctrl + D\n' +
        '• macOS: press ⌘ + D\n\n' +
        'Then confirm to save it to your bookmarks.'
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (status === 'loading') return;

    const trimmed = email.trim();
    if (!trimmed || !EMAIL_RE.test(trimmed)) {
      setStatus('error');
      setMessage('Please enter a valid email address.');
      return;
    }

    setStatus('loading');
    setMessage('');

    try {
      const res = await fetch('/api/capture-return-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: trimmed,
          page_path:
            typeof window !== 'undefined' ? window.location.pathname : '',
          entry_source:
            typeof document !== 'undefined'
              ? document.referrer || 'direct'
              : 'direct',
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setStatus('error');
        setMessage(
          (data && typeof data.error === 'string' && data.error) ||
            'Something went wrong. Please try again.'
        );
        return;
      }

      trackEvent('return_email_captured', {
        page_path:
          typeof window !== 'undefined' ? window.location.pathname : '',
      });
      setStatus('done');
      setMessage("Thanks! We'll send you a link to return.");
    } catch {
      setStatus('error');
      setMessage('Something went wrong. Please try again.');
    }
  }

  return (
    <div
      role="dialog"
      aria-label="Return to Keelstone later"
      className="fixed bottom-4 right-4 z-50 w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:bottom-6 sm:right-6"
    >
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="absolute right-3 top-3 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
      >
        <span aria-hidden className="text-lg leading-none">
          ×
        </span>
      </button>

      <h3 className="pr-6 text-base font-semibold tracking-tight text-slate-900">
        Heading out? Save your spot.
      </h3>
      <p className="mt-1 text-sm text-slate-600">
        Bookmark this page or get a link so you can pick up where you left off.
      </p>

      <div className="mt-4 flex flex-col gap-3">
        <button
          type="button"
          onClick={handleBookmark}
          className="inline-flex w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer"
        >
          Bookmark this page
        </button>

        {status === 'done' ? (
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            {message}
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (status === 'error') {
                  setStatus('idle');
                  setMessage('');
                }
              }}
              placeholder="you@company.com"
              aria-label="Email address"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
            <button
              type="submit"
              disabled={status === 'loading'}
              className="inline-flex w-full items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
            >
              {status === 'loading'
                ? 'Sending…'
                : 'Get a link to return later'}
            </button>
            {status === 'error' && (
              <p className="text-sm text-red-600">{message}</p>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
