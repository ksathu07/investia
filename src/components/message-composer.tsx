'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * Reply box.
 *
 * Shown only on an open thread — a closed one is finished, and putting a disabled composer
 * in front of somebody invites them to discover the rule by being refused.
 */
export function MessageComposer({ threadId }: { threadId: string }) {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (body.trim().length === 0) return;

    setPending(true);
    setError(null);

    try {
      const response = await fetch(`/api/messages/${threadId}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': readCsrfToken(),
        },
        body: JSON.stringify({ body }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(payload.error?.message ?? 'That message could not be sent.');
        setPending(false);
        return;
      }

      setBody('');
      setPending(false);
      // Re-render so the message list reflects the new row and the thread's read state.
      router.refresh();
    } catch {
      setError('We could not reach the server. Your message has not been sent.');
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-6">
      <label htmlFor={`reply-${threadId}`} className="sr-only">
        Reply
      </label>
      <textarea
        id={`reply-${threadId}`}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        rows={3}
        maxLength={10_000}
        placeholder="Write a reply…"
        className="w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3.5 py-3 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none"
      />
      <p role="alert" aria-live="assertive" className="mt-1 min-h-5 text-xs text-[var(--color-critical)]">
        {error}
      </p>
      <button
        type="submit"
        disabled={pending || body.trim().length === 0}
        className="mt-2 rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)] disabled:opacity-50"
      >
        {pending ? 'Sending…' : 'Send'}
      </button>
    </form>
  );
}

function readCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)investio_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}