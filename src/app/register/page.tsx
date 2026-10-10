import Link from 'next/link';
import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth-form';

export const metadata: Metadata = {
  title: 'Create your profile',
  robots: { index: false, follow: false },
};

/**
 * Registration.
 *
 * The bullet list under the form is the most important copy on this page. A person deciding
 * whether to put their work history on a platform needs to know, before typing anything, that
 * nothing here is scored, that a claim stays their own word until somebody else checks it,
 * and that support is not an investment. Telling them afterwards is how you end up with
 * people who did not read the terms.
 */
export default function RegisterPage() {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-16">
      <Link href="/" className="mb-8 flex items-center gap-2.5 self-start">
        <span
          aria-hidden="true"
          className="grid size-7 place-items-center rounded-md bg-[var(--color-accent)] text-xs font-bold text-[var(--color-surface-0)]"
        >
          IV
        </span>
        <span className="text-sm font-semibold tracking-[0.14em]">INVESTIO</span>
      </Link>

      <h1 className="text-2xl font-semibold tracking-tight">Create your profile</h1>
      <p className="mt-2 text-sm text-[var(--color-ink-secondary)]">
        Three things about how this works, before you type anything.
      </p>

      <ul className="mt-5 space-y-3 text-sm text-[var(--color-ink-secondary)]">
        <li className="flex gap-2.5">
          <span aria-hidden="true" className="select-none text-[var(--color-accent)]">
            —
          </span>
          <span>
            <strong className="font-semibold text-[var(--color-ink-primary)]">Nothing here is
            scored into a rating.</strong> There is no potential score, no percentile and no
            ranking. Thirteen dimensions are reported separately, each with its formula and its
            own limitations.
          </span>
        </li>
        <li className="flex gap-2.5">
          <span aria-hidden="true" className="select-none text-[var(--color-accent)]">
            —
          </span>
          <span>
            <strong className="font-semibold text-[var(--color-ink-primary)]">Your claims start
            as your own words.</strong> They only carry more weight once somebody else has
            examined the evidence behind them, and you can see exactly who and how far.
          </span>
        </li>
        <li className="flex gap-2.5">
          <span aria-hidden="true" className="select-none text-[var(--color-accent)]">
            —
          </span>
          <span>
            <strong className="font-semibold text-[var(--color-ink-primary)]">Support is not an
            investment.</strong> Money raised through a support campaign is released against
            verified work. This platform does not take an equity stake and does not promise a
            return.
          </span>
        </li>
      </ul>

      <AuthForm mode="register" />
    </main>
  );
}