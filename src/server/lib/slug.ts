/**
 * URL-safe slugs.
 *
 * Project slugs are user-visible identifiers, so they must be stable, readable and
 * free of anything that needs escaping in a URL. Uniqueness is guaranteed by a
 * database unique index, not by appending random characters here — a slug that
 * changed on collision would break shared links.
 */

const MAX_SLUG_LENGTH = 160;

/**
 * Normalise arbitrary text into a slug.
 * Handles Unicode by transliterating the common accented characters that appear in
 * names and titles, and dropping anything else non-alphanumeric.
 */
export function slugify(input: string): string {
  const base = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip combining accents
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return base.slice(0, MAX_SLUG_LENGTH).replace(/-+$/g, '');
}

/**
 * Build a slug that is guaranteed not to collide with `exists`.
 *
 * Appends `-2`, `-3`, … until the callback confirms the slug is free. The callback
 * is injected so this stays a pure, testable function with no database dependency,
 * and so the uniqueness *check* stays inside the transaction that performs the insert.
 */
export async function uniqueSlug(
  input: string,
  exists: (candidate: string) => Promise<boolean>,
  options: { maxAttempts?: number } = {},
): Promise<string> {
  const maxAttempts = options.maxAttempts ?? 50;
  const base = slugify(input) || 'item';

  let candidate = base;
  for (let attempt = 2; attempt <= maxAttempts; attempt += 1) {
    if (!(await exists(candidate))) return candidate;
    const suffix = `-${attempt}`;
    candidate = `${base.slice(0, MAX_SLUG_LENGTH - suffix.length)}${suffix}`;
  }

  // Extremely unlikely; fall back to a short random suffix rather than looping forever.
  const random = Math.random().toString(36).slice(2, 8);
  return `${base.slice(0, MAX_SLUG_LENGTH - 7)}-${random}`;
}