'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * Sign in and registration.
 *
 * A plain form posting to the API through `fetch`, rather than a server action. The API
 * already handles CSRF, rate limiting and validation through one pipeline, and a second path
 * through the same logic is a second thing to keep in step with it.
 *
 * Two details that are easy to get wrong and matter:
 *
 *  - **The CSRF token is read from the cookie the session route issues**, and the error
 *    state comes from the server rather than being invented locally. A form that says
 *    "something went wrong" for a validation failure teaches people that the form is broken.
 *  - **Failure messages quote what the server said.** "That email and password combination
 *    was not recognised" is honest; picking the field that is wrong would tell an attacker
 *    which half of the pair they had right.
 */

export interface AuthFormProps {
  mode: 'login' | 'register';
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    const payload =
      mode === 'login'
        ? { email: field(form, 'email'), password: field(form, 'password') }
        : {
            email: field(form, 'email'),
            password: field(form, 'password'),
            displayName: field(form, 'displayName'),
            handle: field(form, 'handle'),
            acceptTerms: form.get('acceptTerms') === 'on',
          };

    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': readCsrfToken(),
        },
        body: JSON.stringify(payload),
      });

      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };

      if (!response.ok) {
        setError(body.error?.message ?? 'That did not work. Please try again.');
        setPending(false);
        return;
      }

      router.push('/dashboard');
      router.refresh();
    } catch {
      // A network failure is not a validation failure and must not read as one.
      setError('We could not reach the server. Check your connection and try again.');
      setPending(false);
    }
  }

  const inputClass =
    'mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none';

  return (
    <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
      {mode === 'register' ? (
        <>
          <label className="block text-sm">
            Your name
            <input name="displayName" required maxLength={120} className={inputClass} autoComplete="name" />
          </label>
          {/*
            The help text sits *outside* the <label> on purpose. Nested inside it, the
            sentence becomes part of the input's accessible name, so a screen reader
            announces "A handle Letters, numbers and underscores" as the field name —
            which is how help text stops being help. `aria-describedby` associates it
            properly instead.
          */}
          <div className="block text-sm">
            <label htmlFor="handle">A handle</label>
            <input
              id="handle"
              name="handle"
              required
              minLength={3}
              maxLength={40}
              pattern="[A-Za-z0-9_]+"
              className={inputClass}
              autoComplete="username"
              aria-describedby="handle-help"
            />
            <p id="handle-help" className="mt-1 text-xs text-[var(--color-ink-muted)]">
              Letters, numbers and underscores. This becomes your profile address.
            </p>
          </div>
        </>
      ) : null}

      <label className="block text-sm">
        Email
        <input name="email" type="email" required className={inputClass} autoComplete="email" />
      </label>

      <div className="block text-sm">
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          required
          minLength={12}
          className={inputClass}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          aria-describedby={mode === 'register' ? 'password-help' : undefined}
        />
        {mode === 'register' ? (
          <p id="password-help" className="mt-1 text-xs text-[var(--color-ink-muted)]">
            At least 12 characters. Length matters far more than symbols.
          </p>
        ) : null}
      </div>

      {mode === 'register' ? (
        <label className="flex items-start gap-2.5 text-sm text-[var(--color-ink-secondary)]">
          <input name="acceptTerms" type="checkbox" required className="mt-1" />
          <span>
            I understand that claims I make are my own until somebody else verifies them, and
            that this platform does not assign me a score.
          </span>
        </label>
      ) : null}

      {/* Announced rather than only coloured, so a failure is not a silent no-op. */}
      <p role="alert" aria-live="assertive" className="min-h-5 text-sm text-[var(--color-critical)]">
        {error}
      </p>

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-[var(--color-accent)] px-4 py-2.5 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)] disabled:opacity-60"
      >
        {pending ? 'Working…' : mode === 'login' ? 'Sign in' : 'Create my profile'}
      </button>
    </form>
  );
}

/**
 * Read one field as text.
 *
 * `FormData.get()` returns `File | string`, so `String()` on it would stringify a `File` as
 * `"[object File]"` and post that. Guarding here means every call site is a plain string.
 */
function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

/**
 * The CSRF cookie is deliberately readable by JavaScript — that is the double-submit
 * pattern, and the value is useless without the session cookie, which is HttpOnly.
 */
function readCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)investio_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}