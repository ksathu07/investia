'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * File a report.
 *
 * Three things are true here that a reporting form usually gets wrong, and all three are
 * stated on the screen rather than buried in a policy link:
 *
 *  1. **You will not be told if you were reported, but you will be told what happened to
 *     your report.** Both halves matter. The first is what makes the queue worth trusting;
 *     the second is what stops somebody deciding that reporting is pointless. Being told
 *     "we looked and it was fine" is a real answer and is not the same as silence.
 *  2. **You cannot report yourself.** The service refuses it, and saying so up front is fairer
 *     than letting somebody compose a paragraph and then be rejected by a server.
 *  3. **Describe what happened, not who they are.** The minimum is 20 characters because a
 *     three-word report gives a reviewer nothing to act on, and the cost of acting badly falls
 *     on the reported party.
 */

const REASONS = [
  { value: 'ABUSE', label: 'Abusive or harassing behaviour' },
  { value: 'SPAM', label: 'Spam or repeated unwanted content' },
  { value: 'MISLEADING', label: 'Claims that misrepresent what was done' },
  { value: 'IMPERSONATION', label: 'Pretending to be somebody else' },
  { value: 'SCAM', label: 'Attempting to deceive for money' },
  { value: 'OTHER', label: 'Something else' },
] as const;

export interface ReportFormProps {
  targetType: string;
  targetId: string;
  targetLabel: string;
}

export function ReportForm({ targetType, targetId, targetLabel }: ReportFormProps) {
  const router = useRouter();
  const [reason, setReason] = useState<string>('ABUSE');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const tooShort = description.trim().length > 0 && description.trim().length < 20;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);

    try {
      const response = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': readCsrfToken() },
        body: JSON.stringify({
          targetType,
          targetId,
          reason,
          description: description.trim(),
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(payload.error?.message ?? 'That report could not be filed.');
        setPending(false);
        return;
      }

      // Straight to the report's own page, which is the only place its status is visible.
      router.push('/reports');
      router.refresh();
    } catch {
      setError('We could not reach the server. Nothing was filed.');
      setPending(false);
    }
  }

  const field =
    'mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none';

  return (
    <form onSubmit={onSubmit} className="card p-5" aria-labelledby="report-heading">
      <h2 id="report-heading" className="text-sm font-semibold">
        Report {targetLabel}
      </h2>

      <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
        <li>
          <strong className="text-[var(--color-ink-secondary)]">The person you report will not
          be told.</strong> If they knew, the only useful response available to them would be to
          change their behaviour, and then reports stop describing what happened.
        </li>
        <li>
          <strong className="text-[var(--color-ink-secondary)]">You will be told what happened
          to it.</strong> Including if the answer is &ldquo;we looked and it was fine&rdquo;.
        </li>
        <li>You cannot report something you posted yourself.</li>
      </ol>

      <div className="mt-5 space-y-4">
        <label className="block text-sm">
          What is wrong
          <select
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className={field}
          >
            {REASONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        {/*
          The help text sits outside the <label>. Nested inside it, the sentence becomes part
          of the field's accessible name and a screen reader announces it as the label — which
          is how help text stops being help.
        */}
        <div className="block text-sm">
          <label htmlFor="report-description">What happened</label>
          <textarea
            id="report-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={5}
            required
            minLength={20}
            maxLength={5_000}
            placeholder="Describe what happened, and where. Describe the behaviour rather than the person."
            className={field}
            aria-describedby="description-help"
          />
          <span
            id="description-help"
            className={`mt-1 block text-xs ${tooShort ? 'text-[var(--color-caution)]' : 'text-[var(--color-ink-muted)]'}`}
          >
            {tooShort
              ? 'A little more detail — a reviewer needs something they can act on.'
              : 'A reviewer acts on this, and the cost of acting badly falls on the person you name.'}
          </span>
        </div>
      </div>

      <p role="alert" aria-live="assertive" className="mt-2 min-h-5 text-xs text-[var(--color-critical)]">
        {error}
      </p>

      <button
        type="submit"
        disabled={pending || tooShort}
        className="mt-2 rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)] disabled:opacity-50"
      >
        {pending ? 'Filing…' : 'File this report'}
      </button>
    </form>
  );
}

function readCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)investio_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}