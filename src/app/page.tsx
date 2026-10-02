import Link from 'next/link';
import type { Metadata } from 'next';
import { LandingNav } from '@/components/marketing/landing-nav';
import {
  EvidencePipeline,
  HowItWorks,
  ProblemStatement,
  SolutionOverview,
  TalentJourney,
  ClosingCta,
} from '@/components/marketing/sections';
import { CapabilityMatrix, EngineShowcase, TrustLadder, SupportInfrastructure } from '@/components/marketing/modules';

export const metadata: Metadata = {
  title: 'INVESTIO — People Investing in People',
  description:
    'An intelligent infrastructure for discovering, developing, verifying and supporting human potential. Evidence first. Transparent intelligence.',
};

/**
 * Marketing surface.
 *
 * Deliberate omissions: no fabricated customer logos, no invented usage
 * statistics, no testimonials. Numbers appear only where they describe the
 * system's own mechanics (e.g. the 13 potential dimensions), never as claims
 * about traction.
 */
export default function LandingPage() {
  return (
    <div className="relative min-h-dvh overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[520px] opacity-60"
        style={{
          background:
            'radial-gradient(ellipse 80% 60% at 50% 0%, color-mix(in oklch, var(--color-accent) 16%, transparent), transparent 70%)',
        }}
      />

      <LandingNav />

      <main id="main">
        {/* ---------------------------------------------------------------- Hero */}
        <section className="relative mx-auto max-w-6xl px-6 pt-24 pb-20 sm:pt-32">
          <p className="label-caps mb-6">Human-potential intelligence infrastructure</p>
          <h1 className="text-balance text-5xl font-semibold leading-[1.05] tracking-tight sm:text-7xl">
            INVESTIO
          </h1>
          <p className="mt-4 text-2xl font-medium tracking-tight text-[var(--color-accent)] sm:text-3xl">
            PEOPLE INVESTING IN PEOPLE.
          </p>
          <p className="mt-8 max-w-2xl text-pretty text-lg leading-relaxed text-[var(--color-ink-secondary)]">
            An intelligent infrastructure for discovering, developing, verifying and supporting
            human potential.
          </p>
          <div className="mt-10 flex flex-wrap items-center gap-4">
            <Link
              href="/register"
              className="rounded-lg bg-[var(--color-accent)] px-6 py-3 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)]"
            >
              Create your profile
            </Link>
            <Link
              href="/login"
              className="rounded-lg border border-[var(--color-border-strong)] px-6 py-3 text-sm font-semibold text-[var(--color-ink-primary)] transition hover:bg-[var(--color-surface-2)]"
            >
              Sign in
            </Link>
          </div>

          <p className="mt-14 max-w-3xl rounded-lg border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] p-5 text-sm leading-relaxed text-[var(--color-ink-muted)]">
            <strong className="font-semibold text-[var(--color-ink-secondary)]">
              How INVESTIO uses AI:
            </strong>{' '}
            the system reduces uncertainty using evidence you can inspect. It does not predict
            anyone&apos;s future, assigns no probability of success, and never estimates financial
            returns. Every claim carries its evidence, confidence, uncertainty and limitations.
          </p>
        </section>

        <ProblemStatement />
        <SolutionOverview />
        <HowItWorks />
        <EngineShowcase />
        <TrustLadder />
        <CapabilityMatrix />
        <SupportInfrastructure />
        <TalentJourney />
        <EvidencePipeline />
        <ClosingCta />
      </main>

      <footer className="border-t border-[var(--color-border-subtle)] py-10">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 text-sm text-[var(--color-ink-faint)] sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} INVESTIO. People investing in people.</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-6">
            <Link href="/docs/PRODUCT" className="hover:text-[var(--color-ink-secondary)]">
              Product
            </Link>
            <Link href="/api/health" className="hover:text-[var(--color-ink-secondary)]">
              System health
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}