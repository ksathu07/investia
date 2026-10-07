import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { resolveReport } from '@/server/modules/reports/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/admin/reports/:id/resolve` — close a report.
 *
 * `reports:manage`, re-checked inside the service. Closing a report is authority over a
 * decision about somebody else's conduct and it is not derived from the report itself, so
 * this is exactly the kind of check that belongs in both places.
 *
 * Both outcomes require a `resolution`. `DISMISSED` means "we looked and it was fine",
 * which is a real answer and is told to the reporter; it is not the same as closing the
 * report without saying anything, which is the outcome that makes people stop reporting.
 *
 * This endpoint records a decision. It does not perform one — removing a message stays a
 * separate, separately-authorised action against `moderation:manage`. Folding the two
 * together would mean a reviewer could redact a message by closing a report, with no
 * `removedBy` record of which decision caused it.
 */

const RESOLVE_PARAMS = z.object({ id: z.string().uuid('Invalid report id') });

const RESOLVE_BODY = z
  .object({
    outcome: z.enum(['RESOLVED', 'DISMISSED']),
    resolution: z.string().trim().min(10).max(2_000),
  })
  .strict();

const postRoute = defineRoute(
  {
    operationId: 'admin.reports.resolve',
    auth: requires('reports:manage'),
    params: RESOLVE_PARAMS,
  },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(RESOLVE_BODY, request);
    const row = await resolveReport(db, auth.userId, params.id, {
      outcome: body.outcome,
      resolution: body.resolution,
      requestId,
    });
    return dataResponse({ data: row }, 200, requestId);
  },
);

export const POST = handlerFor(postRoute);