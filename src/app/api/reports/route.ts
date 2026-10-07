import { defineRoute, handlerFor } from '@/server/http/route';
import { validateJsonBody, validateQuery } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { buildPageMeta } from '@/server/lib/pagination';
import { createReport, listReportsByReporter } from '@/server/modules/reports/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/reports` — the caller's own reports.
 *
 * There is no way to list anybody else's, and `GET /api/reports/:id` is scoped to the
 * reporter in the query rather than checked afterwards, so a stranger gets `404` and learns
 * nothing about whether a report exists.
 *
 * Filing a report is available to every authenticated user, with no capability gate. A
 * reporting system that requires permission to use is not an intake.
 *
 * Note what is *not* here: nothing tells the reported party. That is the whole reason the
 * queue can be trusted — see the header of the reports service.
 */

const LIST_QUERY = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const CREATE_BODY = z
  .object({
    targetType: z.enum([
      'USER',
      'PROJECT',
      'OPPORTUNITY',
      'SUPPORT_CAMPAIGN',
      'MESSAGE',
      'EVIDENCE',
      'MENTOR_PROFILE',
    ]),
    targetId: z.string().uuid(),
    reason: z.string().trim().min(3).max(64),
    description: z.string().trim().min(20).max(5_000),
  })
  .strict();

const getRoute = defineRoute(
  { operationId: 'reports.list', auth: true, params: z.object({}) },
  async ({ auth, db, request, requestId }) => {
    const query = validateQuery(LIST_QUERY, request);
    const rows = await listReportsByReporter(db, auth.userId, query.pageSize);
    return dataResponse(
      { data: rows, meta: buildPageMeta(rows.length, query.page, query.pageSize) },
      200,
      requestId,
    );
  },
);

const postRoute = defineRoute(
  { operationId: 'reports.create', auth: true, params: z.object({}) },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(CREATE_BODY, request);
    const row = await createReport(db, auth.userId, body, { requestId });
    // 201 even when an existing open report was returned: the caller's intent — "there is
    // now a report about this" — is satisfied either way, and a 409 would read as a failure
    // to somebody who pressed the button twice.
    return createdResponse({ data: row }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);