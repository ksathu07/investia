import { defineRoute, handlerFor } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { getReportForReporter } from '@/server/modules/reports/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/reports/:id` — one of the caller's own reports.
 *
 * The reporter filter is in the query, not an `if` afterwards, so somebody else's report is
 * `404` rather than `403`. A `403` confirms the report exists, and a moderation queue's
 * contents are not the business of the platform's users.
 */

const REPORT_PARAMS = z.object({ id: z.string().uuid('Invalid report id') });

const getRoute = defineRoute(
  { operationId: 'reports.get', auth: true, params: REPORT_PARAMS },
  async ({ auth, db, params, requestId }) => {
    const row = await getReportForReporter(db, auth.userId, params.id);
    // `assignedTo` and `resolvedBy` are staff identity. A reporter is owed the decision, not
    // a list of which employees handled it.
    const { assignedTo: _assignedTo, resolvedBy: _resolvedBy, ...rest } = row;
    return dataResponse({ data: { ...rest, wasActedOn: row.status === 'RESOLVED' } }, 200, requestId);
  },
);

export const GET = handlerFor(getRoute);