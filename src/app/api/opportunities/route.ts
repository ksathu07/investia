import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { createOpportunitySchema } from '@/server/modules/opportunities/schemas';
import {
  createOpportunity,
  listOpenOpportunities,
  listOpportunitiesPostedBy,
  matchOpportunitiesFor,
} from '@/server/modules/opportunities/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/opportunities` — three clearly separated views, plus posting.
 *
 * `GET ?scope=open` (default) is the public list of open postings.
 * `GET ?scope=mine` includes the caller's own DRAFTs, which nobody else can see.
 * `GET ?scope=for-me` ranks open postings against the caller's own claims, each with its
 * reasons, missing skills and limitations.
 *
 * `for-me` is computed fresh from current claims rather than read from the match cache. A
 * stale recommendation would tell somebody they are a strong match on the strength of a
 * skill they have since deleted, which is worse than a slightly slower answer.
 *
 * `POST` creates a **DRAFT**, never an open posting: publishing is a separate `PATCH` act, so
 * nothing becomes visible the moment it is written.
 */

const getRoute = defineRoute(
  { operationId: 'opportunities.list', auth: true },
  async ({ auth, db, request, requestId }) => {
    const scope = new URL(request.url).searchParams.get('scope') ?? 'open';

    if (scope === 'mine') {
      const rows = await listOpportunitiesPostedBy(db, auth.userId);
      return dataResponse({ data: rows, meta: { total: rows.length } }, 200, requestId);
    }

    if (scope === 'for-me') {
      const matches = await matchOpportunitiesFor(db, auth.userId);
      return dataResponse({ data: matches, meta: { total: matches.length } }, 200, requestId);
    }

    const rows = await listOpenOpportunities(db);
    return dataResponse({ data: rows, meta: { total: rows.length } }, 200, requestId);
  },
);

const postRoute = defineRoute(
  { operationId: 'opportunities.create', auth: requires('opportunities:create') },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(createOpportunitySchema, request);
    const row = await createOpportunity(db, auth.userId, body, { requestId });
    return createdResponse({ data: row }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);