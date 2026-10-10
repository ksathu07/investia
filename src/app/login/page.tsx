import Link from 'next/link';
import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth-form';

export const metadata: Metadata = {
  title: 'Sign in',
  robots: { index: false, follow: false },
};

/**
 * Sign in.
 *
 * The form says nothing about what a profile is worth, whether the platform can assess you,
 * or what signing in gets you. That is not modesty — it is the same argument the rest of the
 * product makes, applied to the first screen: an onboarding flow that promises an evaluation
 * has already told you the evaluation is the product.
 */
export default function LoginPage() {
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

      <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
      <p className="mt-2 text-sm text-[var(--color-ink-secondary)]">
        Your profile is a record of what you have done and what other people have checked.
      </p>

      <AuthForm mode="login" />

      <p className="mt-6 text-sm text-[var(--color-ink-muted)]">
        No account yet?{' '}
        <Link href="/register" className="text-[var(--color-accent)] underline underline-offset-4">
          Create a profile
        </Link>
      </p>
    </main>
  );
}