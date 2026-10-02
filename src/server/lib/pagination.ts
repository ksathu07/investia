import { z } from 'zod';

/**
 * Pagination.
 *
 * Offset pagination for admin and management tables (which need page numbers and
 * totals), with an explicit hard ceiling so a client cannot request an unbounded
 * result set and exhaust database or memory.
 */

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

export type Pagination = z.infer<typeof paginationSchema>;

export function offsetOf(page: number, pageSize: number): number {
  return (page - 1) * pageSize;
}

export interface PageMeta {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export function buildPageMeta(total: number, page: number, pageSize: number): PageMeta {
  return {
    total,
    page,
    pageSize,
    pageCount: pageSize > 0 ? Math.ceil(total / pageSize) : 0,
  };
}

/**
 * Query-string parsing for list endpoints.
 *
 * `z.coerce.number()` on a missing value yields `NaN`, so absent parameters are
 * dropped before parsing and the schema's defaults apply.
 */
export function parsePagination(searchParams: URLSearchParams): Pagination {
  const raw: Record<string, string> = {};
  for (const key of ['page', 'pageSize'] as const) {
    const value = searchParams.get(key);
    if (value !== null && value.trim() !== '') raw[key] = value;
  }
  return paginationSchema.parse(raw);
}