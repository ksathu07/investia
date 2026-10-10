import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { search, type SearchResult } from '@/server/modules/search/service';
import { SearchForm } from '@/components/search-form';
import { TrustBadge } from '@/components/trust';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Search',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Search results.
 *
 * The page renders `reason` on every result, and `limits` at the top. Both are part of the
 * product's argument rather than decoration:
 *
 *  - a result whose strength you cannot inspect is a rumour, and "matches your profile" with
 *    nothing behind it is how a platform tells somebody they are a fit for something they are
 *    not
 *  - this build has no fuzzy matching, so saying so is the difference between a limitation
 *    and a bug somebody reports as one
 *
 * There is no "verified only" toggle here, and its absence is the product arguing with
 * itself out loud: filtering somebody out because nobody checked their work would mean
 * unverified equals does-not-count. Trust changes ordering and is shown on the result.
 */

interface PageProps {
  searchParams: Promise<{ q?: string; type?: string }>;
}

export default async function SearchPage({ searchParams }: PageProps) {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const params = await searchParams;
  const term = (params.q ?? '').trim();

  const db = await getDb();
  const result =
    term.length >= 2
      ? await search(db, {
          q: term,
          types: params.type ? ([params.type] as never) : undefined,
          limit: 20,
          offset: 0,
        })
      : null;

  return (
    <AppShell displayName={auth.displayName} active="opportunities">
      <header className="mb-8">
        <p className="label-caps">Find people and work</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Search</h1>
      </header>

      <SearchForm initialQuery={term} initialType={params.type} />

      {result ? (
        <div className="mt-8">
          <p className="text-sm text-[var(--color-ink-muted)]">
            {result.total === 0
              ? `Nothing matched “${term}”.`
              : `${result.total} result${result.total === 1 ? '' : 's'} for “${term}”.`}
            {result.total > 0 ? ' Read as: ' : null}
            {result.total > 0 ? <code className="text-xs">{result.interpretedAs}</code> : null}
          </p>

          {/* Say what this build cannot do rather than letting a miss look like a bug. */}
          {result.limits.length > 0 ? (
            <ul className="mt-3 space-y-1 text-xs text-[var(--color-ink-muted)]">
              {result.limits.map((limit) => (
                <li key={limit}>↳ {limit}</li>
              ))}
            </ul>
          ) : null}

          {result.results.length > 0 ? (
            <ul className="mt-6 space-y-3">
              {result.results.map((entry) => (
                <ResultRow key={`${entry.type}:${idOf(entry)}`} entry={entry} />
              ))}
            </ul>
          ) : null}

          {/*
            The absence is stated rather than left implied. A toggle that said "verified only"
            would be the most natural thing to add to this page and it would invert the
            product's central claim, so it is worth saying out loud that it is missing on
            purpose.
          */}
          <p className="mt-8 max-w-2xl text-xs leading-relaxed text-[var(--color-ink-faint)]">
            Unverified records are never hidden from these results. A checked claim rises in
            the ordering and says so; an unchecked one is still findable. Filtering people out
            because nobody has examined their work would mean that unverified does not count,
            which is the opposite of what this platform is for.
          </p>
        </div>
      ) : null}
    </AppShell>
  );
}

function idOf(entry: SearchResult): string {
  switch (entry.type) {
    case 'person':
      return entry.userId;
    case 'skill':
      return entry.slug;
    default:
      return entry.id;
  }
}

function ResultRow({ entry }: { entry: SearchResult }) {
  if (entry.type === 'person') {
    return (
      <li className="card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{entry.displayName}</p>
          {entry.handle ? (
            <span className="text-sm text-[var(--color-ink-muted)]">@{entry.handle}</span>
          ) : null}
          <TrustBadge level={entry.topVerificationStatus} />
        </div>
        {entry.headline ? (
          <p className="mt-1.5 text-sm text-[var(--color-ink-secondary)]">{entry.headline}</p>
        ) : null}
        <p className="mt-2 text-xs text-[var(--color-ink-muted)]">{entry.reason}</p>
      </li>
    );
  }

  if (entry.type === 'project') {
    return (
      <li className="card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{entry.title}</p>
          <TrustBadge level={entry.verificationStatus} />
        </div>
        {entry.summary ? (
          <p className="mt-1.5 text-sm text-[var(--color-ink-secondary)]">{entry.summary}</p>
        ) : null}
        <p className="mt-2 text-xs text-[var(--color-ink-muted)]">{entry.reason}</p>
      </li>
    );
  }

  if (entry.type === 'opportunity') {
    return (
      <li className="card p-4">
        <p className="font-medium">{entry.title}</p>
        {entry.summary ? (
          <p className="mt-1.5 text-sm text-[var(--color-ink-secondary)]">{entry.summary}</p>
        ) : null}
        <p className="mt-2 text-xs text-[var(--color-ink-muted)]">{entry.reason}</p>
      </li>
    );
  }

  return (
    <li className="card p-4">
      <p className="font-medium">{entry.name}</p>
      <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
        {entry.category.toLowerCase()} · {entry.domain ?? 'general'}
      </p>
    </li>
  );
}