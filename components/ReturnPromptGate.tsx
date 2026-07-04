'use client';

import ReturnPrompt from '@/components/ReturnPrompt';
import { useExitIntent } from '@/hooks/useExitIntent';

/**
 * Client wrapper that drives the exit-intent logic and renders the prompt.
 * Rendered site-wide from the (server) root layout so it appears on every page
 * while keeping app/layout.tsx a server component.
 */
export default function ReturnPromptGate() {
  const { shouldShow, dismiss } = useExitIntent();
  return <ReturnPrompt isVisible={shouldShow} onDismiss={dismiss} />;
}
