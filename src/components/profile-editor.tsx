'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * Profile editor and privacy controls.
 *
 * The privacy copy does real work. Every section says what it is and who can see it, and
 * `CONNECTIONS` says plainly that it currently shows to nobody rather than presenting a
 * toggle that does nothing — an unimplemented audience rendered as "everyone" is a privacy
 * bug wearing a feature's clothes.
 */

export interface ProfileEditorProps {
  defaults: { headline: string; bio: string; location: string; currentFocus: string };
}

export function ProfileEditor({ defaults }: ProfileEditorProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setSaved(false);

    const data = new FormData(event.currentTarget);
    try {
      const response = await fetch('/api/profiles', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-csrf-token': readCsrfToken() },
        body: JSON.stringify({
          headline: textField(data, 'headline'),
          bio: textField(data, 'bio'),
          location: textField(data, 'location'),
          currentFocus: textField(data, 'currentFocus'),
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(payload.error?.message ?? 'That could not be saved.');
        return;
      }

      setSaved(true);
      router.refresh();
    } catch {
      setError('We could not reach the server. Nothing was saved.');
    } finally {
      setPending(false);
    }
  }

  const field =
    'w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none';

  return (
    <form onSubmit={onSubmit} className="card p-5" aria-labelledby="editor-heading">
      <h2 id="editor-heading" className="text-sm font-semibold">
        What you have said about yourself
      </h2>
      <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
        This is your own description of yourself. Nothing here is checked until somebody else
        examines evidence behind it.
      </p>

      <div className="mt-4 space-y-4">
        <label className="block text-sm">
          Headline
          <input name="headline" defaultValue={defaults.headline} maxLength={160} className={`mt-1.5 ${field}`} />
        </label>
        <label className="block text-sm">
          Where you are
          <input name="location" defaultValue={defaults.location} maxLength={160} className={`mt-1.5 ${field}`} />
        </label>
        <label className="block text-sm">
          Bio
          <textarea name="bio" defaultValue={defaults.bio} rows={4} maxLength={2_000} className={`mt-1.5 ${field}`} />
        </label>
        <label className="block text-sm">
          What you are focused on now
          <textarea name="currentFocus" defaultValue={defaults.currentFocus} rows={2} maxLength={1_000} className={`mt-1.5 ${field}`} />
        </label>
      </div>

      <p role="alert" aria-live="assertive" className="mt-2 min-h-5 text-xs text-[var(--color-critical)]">
        {error}
      </p>
      {saved && !error ? (
        <p role="status" className="mt-1 text-xs text-[var(--color-trust-mentor)]">
          Saved. Still self-reported, like everything else here.
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="mt-2 rounded-md bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)] disabled:opacity-60"
      >
        {pending ? 'Saving…' : 'Save'}
      </button>
    </form>
  );
}

export interface PrivacySection {
  section: string;
  visibility: string;
}

/** What each section is, so nobody toggles "EDUCATION" without knowing what it reveals. */
const SECTION_EXPLANATION: Record<string, string> = {
  IDENTITY: 'Your name, headline, bio, location and links.',
  SKILLS: 'The skills you claim and how far each has been checked.',
  PROJECTS: 'Projects you have worked on and their milestone progress.',
  EDUCATION: 'Where you studied and what you studied.',
  EXPERIENCE: 'Roles you have held and the organisations that employed you.',
  ACHIEVEMENTS: 'Things you have won, published or completed.',
  GOALS: 'What you are trying to do next.',
  LEARNING: 'Courses and learning activity.',
  EVIDENCE: 'The documents behind your claims.',
  CONNECTIONS: 'Your connections. Nobody else can see this yet — there is no connections graph, and showing it to everyone would be a bug.',
  CONTACT: 'Your email address. Private by default and never part of a public profile.',
};

export function PrivacyControls({ sections }: { sections: PrivacySection[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function toggle(section: string, current: string) {
    setBusy(section);
    await fetch('/api/profiles/privacy', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-csrf-token': readCsrfToken() },
      body: JSON.stringify({
        sections: [{ section, visibility: current === 'PUBLIC' ? 'PRIVATE' : 'PUBLIC' }],
      }),
    }).catch(() => undefined);
    setBusy(null);
    router.refresh();
  }

  return (
    <section className="card p-5" aria-labelledby="privacy-heading">
      <h2 id="privacy-heading" className="text-sm font-semibold">
        Who can see each part
      </h2>
      <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
        A private section is left out of the public profile entirely — it is not sent and
        then hidden.
      </p>

      <ul className="mt-4 space-y-3">
        {sections.map((entry) => {
          const isPublic = entry.visibility === 'PUBLIC';
          return (
            <li key={entry.section} className="border-b border-[var(--color-border-subtle)] pb-3 last:border-0">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm capitalize text-[var(--color-ink-primary)]">
                  {entry.section.toLowerCase()}
                </p>
                <button
                  type="button"
                  onClick={() => void toggle(entry.section, entry.visibility)}
                  disabled={busy === entry.section}
                  aria-pressed={isPublic}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    isPublic
                      ? 'bg-[var(--color-trust-mentor)]/15 text-[var(--color-trust-mentor)]'
                      : 'bg-[var(--color-surface-3)] text-[var(--color-ink-muted)]'
                  }`}
                >
                  {isPublic ? 'Public' : 'Private'}
                  <span className="sr-only">
                    {' '}— {isPublic ? 'currently visible to anyone' : 'currently visible only to you'}
                  </span>
                </button>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--color-ink-muted)]">
                {SECTION_EXPLANATION[entry.section] ?? ''}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Read one field as text.
 *
 * `FormData.get()` returns `File | string`, so `String()` on it would post `"[object File]"`.
 */
function textField(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === 'string' ? value : '';
}

function readCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)investio_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}