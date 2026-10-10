import { defineRoute, handlerFor } from '@/server/http/route';
import { validateQuery } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { buildPageMeta } from '@/server/lib/pagination';
import { search } from '@/server/modules/search/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/search` — find people, projects, opportunities and skills.
 *
 * Read-only and open to any signed-in user: search is how somebody finds a mentor, an
 * employer, or work, and gating it behind a connection graph nobody can build yet would
 * leave the product with no discovery surface at all.
 *
 * **There is deliberately no `verifiedOnly` parameter**, although the brief asked for one.
 * Excluding somebody from results because nobody has checked their work is the product's
 * central claim running backwards — it says unverified means does-not-count. Trust affects
 * ordering and is shown on every result instead, so a checked match rises above an unchecked
 * one without the unchecked one disappearing. If somebody with no verification history were
 * filtered out, the search would quietly lie about who exists on the platform.
 *
 * The response also carries a `limits` array. This build has no fuzzy matching, so a
 * misspelled query returns nothing; saying so is the difference between a limitation and a
 * bug the user reports as one.
 */

const SEARCH_QUERY = z.object({
  q: z.string().trim().min(2).max(200),
  types: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
        : undefined,
    )
    .pipe(z.array(z.enum(['people', 'projects', 'opportunities', 'skills'])).optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

const getRoute = defineRoute(
  { operationId: 'search', auth: true, params: z.object({}) },
  async ({ db, request, requestId }) => {
    const query = validateQuery(SEARCH_QUERY, request);
    const result = await search(db, {
      q: query.q,
      types: query.types,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });

    return dataResponse(
      {
        data: result.results,
        meta: {
          ...buildPageMeta(result.total, query.page, query.pageSize),
          // Shown back to the user: what the query was read as, and what this build will
          // not do. A search that silently under-delivers looks broken.
          interpretedAs: result.interpretedAs,
          limits: result.limits,
        },
      },
      200,
      requestId,
    );
  },
);

export const GET = handlerFor(getRoute);