'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * Send a mentorship request.
 *
 * The form enforces consent in three ways:
 *
 *  - **You cannot request yourself.** The service refuses it; the page does not offer the
 *    form for your own handle.
 *  - **You state what you want.** A request without a focus is not a request — it is a
 *    notification that does nothing.
 *  - **You choose who to ask.** The suggestions are people who have marked themselves as
 *    available and whose expertise overlaps with your skills or goals. You are not assigned.
 */

const _SUGGESTION = {
  id: '',
  handle: '',
  expertise: [] as { slug: string }[],
} as const;

export interface MentorSuggestion {
  id: string;
  handle: string;
  expertise: { slug: string }[];
}

export interface MentorRequestFormProps {
  suggestions: MentorSuggestion[];
}

export function MentorRequestForm({ suggestions }: MentorRequestFormProps) {
  const _router = useRouter();
  const [target, setTarget] = useState('');
  const [focus, setFocus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const _field =
    'mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none';

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) {
      setError('Choose who you are asking.');
      return;
    }
    if (focus.trim().length < 20) {
      setError('Say what you are working on and what you want help with.');
      return;
    }

    setPending(true);
    setError(null);

    try {
      const response = await fetch('/api/mentors/requests', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': readCsrfToken() },
        body: JSON.stringify({ mentorId: target, focusSummary: focus.trim() }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(payload.error?.message ?? 'That request could not be sent.');
        return;
      }

setPending(false);
      (event.currentTarget).reset();
      setTarget('');
      setFocus('');
      _router.refresh();
    } catch {
      setError('We could not reach the server. Nothing was sent.');
      setPending(false);
    }
  }

  const _visible = suggestions.length > 0 || target.length > 0;

  return (
    <section className="card p-5" aria-labelledby="request-heading">
      <h2 id="request-heading" className="text-sm font-semibold">
        Ask a mentor
      </h2>
      <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
        The person you ask chooses whether to say yes. There is no pressure, no timer and no
        auto-accept.
      </p>

      {(!target || focus.trim().length < 20) ? (
        <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
          Choose someone and say what you want help with.
        </p>
      ) : null}

      <form onSubmit={onSubmit} className="mt-4 space-y-4" aria-labelledby="request-heading">
        <label className="block text-sm">
          Who are you asking
          <select
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            className="mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none"
          >
            <option value="">Choose a mentor…</option>
            {suggestions.map((mentor) => (
              <option key={mentor.id} value={mentor.id}>
                {mentor.handle} — {mentor.expertise.slice(0, 3).map((e) => e.slug).join(', ')}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          What you are working on and what you want help with
          <textarea
            name="focusSummary"
            required
            minLength={20}
            maxLength={2_000}
            rows={3}
            className="mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none"
          />
        </label>

        <p role="alert" aria-live="assertive" className="mt-2 min-h-5 text-xs text-[var(--color-critical)]">
          {error}
        </p>

        <button
          type="submit"
          disabled={pending || !target || focus.trim().length < 20}
          className="mt-2 w-full rounded-md bg-[var(--color-trust-mentor)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-trust-mentor)]/80 disabled:opacity-50"
        >
          {pending ? 'Sending…' : 'Send request'}
        </button>
      </form>
    </section>
  );
}

function readCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)investio_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}