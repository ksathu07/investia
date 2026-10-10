'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * Claim a skill.
 *
 * The form has a level and years of experience, and no verification control — which is the
 * point. Level is your own honest description of your own experience, so it is yours to set.
 * *Trust* is somebody else's judgement, and there is no field for it here.
 *
 * The copy names the distinction, because "level 4" and "verified" look like the same kind of
 * number to somebody new and are not: one is a claim, one is an examination.
 */

const LEVELS = [
  { value: '1', label: '1 — I have looked at this' },
  { value: '2', label: '2 — I have used this with help' },
  { value: '3', label: '3 — I can work independently' },
  { value: '4', label: '4 — I can design and review others’ work' },
  { value: '5', label: '5 — I set the standard for this' },
] as const;

const CONTEXTS = [
  { value: 'LEARNING', label: 'Learning it now' },
  { value: 'PROJECT', label: 'Used it on a project' },
  { value: 'WORK', label: 'Used it professionally' },
  { value: 'EXPERT', label: 'Known for it' },
] as const;

export function SkillClaimForm() {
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

    try {
      const response = await fetch('/api/user-skills', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': readCsrfToken() },
        body: JSON.stringify({
          skillSlug: textField(data, 'skillSlug'),
          level: Number(data.get('level') ?? 1),
          context: textField(data, 'context') || 'LEARNING',
          note: textField(data, 'note') || null,
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(payload.error?.message ?? 'That skill could not be claimed.');
        return;
      }

      setSaved(true);
      form.reset();
      router.refresh();
    } catch {
      setError('We could not reach the server. Nothing was changed.');
    } finally {
      setPending(false);
    }
  }

  const field =
    'mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none';

  return (
    <form onSubmit={onSubmit} className="card p-5" aria-labelledby="claim-heading">
      <h2 id="claim-heading" className="text-sm font-semibold">
        Claim a skill
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-[var(--color-ink-muted)]">
        Level is your own honest description of your own experience, so you set it. Trust is
        somebody else&apos;s judgement, and there is no control for it here.
      </p>

      <div className="mt-4 space-y-4">
        {/*
          Help text lives outside the <label>. Nested inside, it becomes part of the field's
          accessible name and a screen reader announces the whole sentence as the label.
          This is the third form in this codebase where that happened; it is worth a lint
          rule rather than a fourth memory.
        */}
        <div className="block text-sm">
          <label htmlFor="skill-slug">Skill</label>
          <input
            id="skill-slug"
            name="skillSlug"
            required
            maxLength={80}
            placeholder="e.g. python"
            className={field}
            aria-describedby="skill-help"
          />
          <span id="skill-help" className="mt-1 block text-xs text-[var(--color-ink-muted)]">
            An existing skill, or a new one you are proposing.
          </span>
        </div>

        <label className="block text-sm">
          Where you are with it
          <select name="level" defaultValue="2" className={field}>
            {LEVELS.map((level) => (
              <option key={level.value} value={level.value}>
                {level.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          In what context
          <select name="context" defaultValue="LEARNING" className={field}>
            {CONTEXTS.map((context) => (
              <option key={context.value} value={context.value}>
                {context.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          Anything to add
          <textarea name="note" rows={2} maxLength={1_000} className={field} />
        </label>
      </div>

      <p role="alert" aria-live="assertive" className="mt-2 min-h-5 text-xs text-[var(--color-critical)]">
        {error}
      </p>
      {saved && !error ? (
        <p role="status" className="mt-1 text-xs text-[var(--color-trust-mentor)]">
          Claimed. It is self-reported until somebody checks the evidence behind it.
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="mt-2 rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)] disabled:opacity-60"
      >
        {pending ? 'Claiming…' : 'Claim it'}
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