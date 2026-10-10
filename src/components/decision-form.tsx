'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * A verification decision.
 *
 * The form mirrors `decideVerificationSchema`, including two constraints that exist for
 * reasons rather than for tidiness:
 *
 *  - **An approval must state the resulting level.** "Approved" without a level would be an
 *    approval of nothing, and the schema refuses it, so the form asks for it.
 *  - **A rejection must not carry one.** Rejecting while also naming the level it *would*
 *    have been would be two contradictory decisions in one request.
 *
 * `allowedMethods` comes from the reviewer's roles, not from the platform. A talent user gets
 * no queue at all rather than a queue every entry of which will be refused.
 */

export interface DecisionFormProps {
  submissionId: string;
  allowedMethods: readonly string[];
}

/**
 * The strongest level each method can grant.
 *
 * Shown next to the option so a reviewer picks the *method* they actually examined rather
 * than the highest level on offer. A mentor who examined a document has seen a document; they
 * have not convened an organization to attest to employment.
 */
const METHOD_CEILING: Record<string, string> = {
  DOCUMENT: 'DOCUMENT_VERIFIED',
  EXTERNAL_SOURCE: 'SOURCE_VERIFIED',
  MENTOR: 'MENTOR_VERIFIED',
  ORGANIZATION: 'ORGANIZATION_VERIFIED',
  ASSESSMENT: 'MENTOR_VERIFIED',
  ADMIN_REVIEW: 'ORGANIZATION_VERIFIED',
};

export function DecisionForm({ submissionId, allowedMethods }: DecisionFormProps) {
  const router = useRouter();
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED' | 'NEEDS_INFO'>('APPROVED');
  const [method, setMethod] = useState(allowedMethods[0] ?? 'DOCUMENT');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  // A rejection must not name a level; an approval must. The schema enforces both, and the
  // form enforces them before the request is made rather than after it is refused.
  const needsLevel = decision === 'APPROVED';
  const tooShortForRejection = decision !== 'APPROVED' && notes.trim().length < 10;
  const blocked = tooShortForRejection;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);

    try {
      const response = await fetch(`/api/verification/submissions/${submissionId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-csrf-token': readCsrfToken() },
        body: JSON.stringify({
          decision,
          method,
          // Sent only when it is meaningful. Including it on a rejection would be two
          // contradictory decisions in one request, which the schema refuses.
          ...(needsLevel ? { resultingStatus: METHOD_CEILING[method] } : {}),
          notes: notes.trim() || null,
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(payload.error?.message ?? 'That decision could not be recorded.');
        return;
      }

      setDone(true);
      router.refresh();
    } catch {
      setError('We could not reach the server. No decision was recorded.');
    } finally {
      setPending(false);
    }
  }

  const field =
    'mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] focus:border-[var(--color-accent)] focus:outline-none';

  if (done) {
    return (
      <p role="status" className="mt-4 text-sm text-[var(--color-trust-mentor)]">
        Recorded. It is written to the ledger under your name and cannot be edited afterwards.
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 border-t border-[var(--color-border-subtle)] pt-4">
      <fieldset>
        <legend className="text-xs font-semibold text-[var(--color-ink-secondary)]">
          Your decision
        </legend>

        <div className="mt-2 flex flex-wrap gap-4">
          {(['APPROVED', 'NEEDS_INFO', 'REJECTED'] as const).map((option) => (
            <label key={option} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="decision"
                value={option}
                checked={decision === option}
                onChange={() => setDecision(option)}
              />
              {option === 'APPROVED'
                ? 'I have checked it'
                : option === 'NEEDS_INFO'
                  ? 'I need more information'
                  : 'I am not accepting it'}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-4 space-y-3">
        <label className="block text-sm">
          What did you examine
          <select value={method} onChange={(e) => setMethod(e.target.value)} className={field}>
            {allowedMethods.map((option) => (
              <option key={option} value={option}>
                {option.replace(/_/g, ' ').toLowerCase()} — can reach{' '}
                {(METHOD_CEILING[option] ?? '').replace(/_/g, ' ').toLowerCase()}
              </option>
            ))}
          </select>
          {/* A reviewer picks the method they used, not the highest level available. */}
          <span className="mt-1 block text-xs text-[var(--color-ink-muted)]">
            The level an approval reaches is set by the method, not chosen separately.
          </span>
        </label>

        <label className="block text-sm">
          {needsLevel ? 'Notes (optional)' : 'Why — the person will read this'}
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={3}
            maxLength={4_000}
            className={field}
            aria-describedby="notes-help"
          />
          <span
            id="notes-help"
            className={`mt-1 block text-xs ${tooShortForRejection ? 'text-[var(--color-caution)]' : 'text-[var(--color-ink-muted)]'}`}
          >
            {needsLevel
              ? 'Optional, but somebody deciding differently later would find it useful.'
              : 'A decision without a reason gives the person nothing to act on.'}
          </span>
        </label>
      </div>

      <p className="mt-4 text-xs leading-relaxed text-[var(--color-ink-muted)]">
        This is written to an append-only ledger under your name. It cannot be edited
        afterwards — a later decision adds another record rather than replacing this one.
      </p>

      <p role="alert" aria-live="assertive" className="mt-2 min-h-5 text-xs text-[var(--color-critical)]">
        {error}
      </p>

      <button
        type="submit"
        disabled={pending || blocked}
        className="mt-2 rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)] disabled:opacity-50"
      >
        {pending ? 'Recording…' : 'Record this decision'}
      </button>
    </form>
  );
}

function readCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)investio_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}