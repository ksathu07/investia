'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

/**
 * Attach evidence to a claim.
 *
 * Two rules shape this form, and both are visible in what it does *not* let you do:
 *
 *  - **No strength slider and no status picker.** The API's request schema has neither field,
 *    because a claimant who could set the level of their own evidence would make the whole
 *    verification layer decorative. The form mirrors the schema exactly, so what you can type
 *    is what a reviewer will actually consider.
 *  - **Attaching and asking are different.** This form attaches a record. Asking somebody to
 *    examine it is a separate submission, because the record exists before anybody has looked
 *    at it and the two states must not be conflated.
 */

export interface EvidenceTarget {
  id: string;
  label: string;
  subjectType: 'USER_SKILL' | 'PROJECT';
}

export interface EvidenceFormProps {
  skills: EvidenceTarget[];
  projects: EvidenceTarget[];
}

export function EvidenceForm({ skills, projects }: EvidenceFormProps) {
  const router = useRouter();
  const [subject, setSubject] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  const targets = useMemo(() => [...skills, ...projects], [skills, projects]);
  const selected = targets.find((target) => target.id === subject);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) {
      setError('Choose what this evidence is about.');
      return;
    }

    setPending(true);
    setError(null);
    setSaved(false);

    // Captured before the first `await`. React clears `event.currentTarget` once the
    // handler yields, so reaching for it afterwards throws — and inside a try/catch that
    // turns a *successful* attach into a spurious "could not reach the server". This was a
    // real bug: the form reported failure for work it had actually done.
    const form = event.currentTarget;
    const data = new FormData(form);

    try {
      const response = await fetch('/api/verification/evidence', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': readCsrfToken() },
        body: JSON.stringify({
          subjectType: selected.subjectType,
          subjectId: selected.id,
          title: textField(data, 'title'),
          detail: textField(data, 'detail') || null,
          sourceType: textField(data, 'sourceType') || 'USER_INPUT',
          artifactUrl: textField(data, 'artifactUrl') || null,
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(payload.error?.message ?? 'That evidence could not be attached.');
        return;
      }

      setSaved(true);
      form.reset();
      setSubject('');
      router.refresh();
    } catch {
      setError('We could not reach the server. Nothing was attached.');
    } finally {
      setPending(false);
    }
  }

  const field =
    'mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none';

  return (
    <form onSubmit={onSubmit} className="card p-5" aria-labelledby="attach-heading">
      <h2 id="attach-heading" className="text-sm font-semibold">
        Attach evidence
      </h2>
      <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
        Record what supports a claim. This does not ask anybody to check it yet.
      </p>

      <div className="mt-4 space-y-4">
        <label className="block text-sm">
          About
          <select
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            className={field}
          >
            <option value="">Choose a skill or project…</option>
            {skills.length > 0 ? (
              <optgroup label="Skills">
                {skills.map((skill) => (
                  <option key={skill.id} value={skill.id}>
                    {skill.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {projects.length > 0 ? (
              <optgroup label="Projects">
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>

        <label className="block text-sm">
          What it shows
          <input name="title" required minLength={2} maxLength={200} className={field} />
        </label>

        <label className="block text-sm">
          Detail
          <textarea name="detail" rows={3} maxLength={4_000} className={field} />
        </label>

        <label className="block text-sm">
          Where it came from
          <select name="sourceType" defaultValue="USER_INPUT" className={field}>
            <option value="USER_INPUT">Something I did or produced</option>
            <option value="THIRD_PARTY_REPORT">A report by somebody else</option>
            <option value="PUBLIC_RECORD">A public record</option>
            <option value="METRIC">A measurement</option>
          </select>
        </label>

        <label className="block text-sm">
          A link, if there is one
          <input
            name="artifactUrl"
            type="url"
            placeholder="https://…"
            className={field}
            aria-describedby="url-help"
          />
          <span id="url-help" className="mt-1 block text-xs text-[var(--color-ink-muted)]">
            Optional. A repository, a live demo, a published result.
          </span>
        </label>
      </div>

      <p role="alert" aria-live="assertive" className="mt-2 min-h-5 text-xs text-[var(--color-critical)]">
        {error}
      </p>
      {saved && !error ? (
        <p role="status" className="mt-1 text-xs text-[var(--color-trust-mentor)]">
          Attached. It is on your record as self-reported until a reviewer looks at it.
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="mt-2 rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)] disabled:opacity-60"
      >
        {pending ? 'Attaching…' : 'Attach'}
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