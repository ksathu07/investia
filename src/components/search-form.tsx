'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * The search box.
 *
 * A `<form method="get">` so it works without JavaScript and so a search URL is shareable
 * and bookmarkable. The submit button is intercepted only to push the URL without a full
 * server round-trip for the navigation itself.
 */

const TYPES = [
  { value: '', label: 'Everything' },
  { value: 'people', label: 'People' },
  { value: 'projects', label: 'Projects' },
  { value: 'opportunities', label: 'Opportunities' },
  { value: 'skills', label: 'Skills' },
] as const;

export interface SearchFormProps {
  initialQuery: string;
  initialType?: string;
}

export function SearchForm({ initialQuery, initialType }: SearchFormProps) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [type, setType] = useState(initialType ?? '');

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (type) params.set('type', type);
    router.push(`/search${params.size > 0 ? `?${params}` : ''}`);
  }

  return (
    <form onSubmit={onSubmit} role="search" className="flex flex-wrap gap-3">
      <label className="flex-1 basis-64">
        <span className="sr-only">Search</span>
        <input
          type="search"
          name="q"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Try a skill, a name, or what somebody built"
          minLength={2}
          maxLength={200}
          className="w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3.5 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none"
        />
      </label>

      <label>
        <span className="sr-only">Limit to one kind of result</span>
        <select
          name="type"
          value={type}
          onChange={(event) => setType(event.target.value)}
          className="rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-secondary)] focus:border-[var(--color-accent)] focus:outline-none"
        >
          {TYPES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <button
        type="submit"
        className="rounded-md bg-[var(--color-accent)] px-5 py-2.5 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)]"
      >
        Search
      </button>
    </form>
  );
}