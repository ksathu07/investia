import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateQuery } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { buildPageMeta } from '@/server/lib/pagination';
import { listReports } from '@/server/modules/reports/service';
import type { ReportRow } from '@/server/db/schema/trust';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/admin/reports` — the moderation queue.
 *
 * `reports:manage`, and under `/api/admin` because this list is the one place on the
 * platform where somebody reads descriptions of other people's behaviour.
 *
 * Oldest first, and unresolved by default. A queue sorted newest-first buries the oldest
 * report, which is the one whose reporter has been waiting longest and has heard nothing.
 *
 * There is no filter by target *user*. Searching reports by who has been reported builds a
 * dossier on that user, and a moderator with that in one place will eventually use it. The
 * queue is for working a report, not for profiling an account.
 */

const LIST_QUERY = z.object({
  status: z
    .enum(['OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED'])
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

const getRoute = defineRoute(
  { operationId: 'admin.reports.list', auth: requires('reports:manage') },
  async ({ db, request, requestId }) => {
    const query = validateQuery(LIST_QUERY, request);
    const status: ReportRow['status'][] = query.status
      ? [query.status]
      : ['OPEN', 'REVIEWING'];
    const { rows, total } = await listReports(db, {
      status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });

    return dataResponse(
      { data: rows, meta: buildPageMeta(total, query.page, query.pageSize) },
      200,
      requestId,
    );
  },
);

export const GET = handlerFor(getRoute);