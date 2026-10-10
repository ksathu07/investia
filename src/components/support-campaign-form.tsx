'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * Raise a support campaign.
 *
 * The copy is the feature. Somebody about to ask for money on a platform has to be told, in
 * the same screen, that this is not an investment and that they will not be the person who
 * approves their own release. Both are enforced server-side; neither is obvious from a blank
 * form.
 *
 * There is deliberately **no** field for a return, a percentage or a share. The schema cannot
 * represent one, and copy promising a return is rejected before a campaign can be published —
 * which is why the hint under the description mentions that guard rather than just asking for
 * description.
 */

const KINDS = [
  { value: 'GRANT', label: 'Grant — funding a piece of work' },
  { value: 'REVENUE_SHARE', label: 'Revenue share — repaid out of what the work earns' },
  { value: 'LOAN', label: 'Loan — repayable, with no promise of profit' },
  { value: 'IN_KIND', label: 'In kind — time, tools or materials rather than money' },
] as const;

/** Phrasings `financialPromiseGuard` rejects. Shown so the rejection is not a surprise. */
const REFUSED_PHRASINGS = [
  'guaranteed returns',
  'risk-free',
  'fixed return',
  'profit share',
  'monthly income guaranteed',
];

export function SupportCampaignForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setSaved(false);

    const form = event.currentTarget;
    const data = new FormData(form);
    const rawTarget = textField(data, 'targetAmount').trim();

    try {
      const response = await fetch('/api/support/campaigns', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': readCsrfToken() },
        body: JSON.stringify({
          title: textField(data, 'title'),
          description: textField(data, 'description'),
          supportKind: textField(data, 'supportKind'),
          targetAmount: rawTarget === '' ? null : Number(rawTarget),
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(payload.error?.message ?? 'That campaign could not be created.');
        return;
      }

      setSaved(true);
      form.reset();
      router.refresh();
    } catch {
      setError('We could not reach the server. Nothing was created.');
    } finally {
      setPending(false);
    }
  }

  const field =
    'mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none';

  return (
    <form onSubmit={onSubmit} className="card p-5" aria-labelledby="campaign-heading">
      <h2 id="campaign-heading" className="text-sm font-semibold">
        Raise a campaign
      </h2>

      <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
        <li>
          <strong className="text-[var(--color-ink-secondary)]">This is not an investment.</strong>{' '}
          No equity, no return, no promise. The platform cannot represent one — there is no
          field for a return anywhere in the schema.
        </li>
        <li>
          <strong className="text-[var(--color-ink-secondary)]">Money moves against verified
          work.</strong> Not against a promise and not against a date.
        </li>
        <li>
          <strong className="text-[var(--color-ink-secondary)]">You will not approve your own
          release.</strong> Somebody else verifies each milestone.
        </li>
      </ul>

      <div className="mt-5 space-y-4">
        <label className="block text-sm">
          Title
          <input name="title" required minLength={5} maxLength={200} className={field} />
        </label>

        <label className="block text-sm">
          What the support pays for
          <textarea
            name="description"
            required
            minLength={20}
            rows={4}
            maxLength={10_000}
            className={field}
            aria-describedby="description-help"
          />
          <span id="description-help" className="mt-1 block text-xs text-[var(--color-ink-muted)]">
            Say what the money buys. Copy promising a return is rejected —{' '}
            {REFUSED_PHRASINGS.slice(0, 2).join(', ')} and similar will be refused before the
            campaign can be published.
          </span>
        </label>

        <label className="block text-sm">
          Kind
          <select name="supportKind" defaultValue="GRANT" className={field}>
            {KINDS.map((kind) => (
              <option key={kind.value} value={kind.value}>
                {kind.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          Target, if you have one
          <input
            name="targetAmount"
            type="number"
            min={0}
            step="1"
            className={field}
            aria-describedby="target-help"
          />
          <span id="target-help" className="mt-1 block text-xs text-[var(--color-ink-muted)]">
            A goal, not a commitment. Leave it blank and there is simply no target.
          </span>
        </label>
      </div>

      <p role="alert" aria-live="assertive" className="mt-2 min-h-5 text-xs text-[var(--color-critical)]">
        {error}
      </p>
      {saved && !error ? (
        <p role="status" className="mt-1 text-xs leading-relaxed text-[var(--color-ink-secondary)]">
          Created — but it is not visible yet. A reviewer has to approve it, and it only goes
          public once the risk disclosure is attached.
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="mt-2 rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)] disabled:opacity-60"
      >
        {pending ? 'Creating…' : 'Create campaign'}
      </button>
    </form>
  );
}

function textField(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === 'string' ? value : '';
}

function readCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)investio_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}