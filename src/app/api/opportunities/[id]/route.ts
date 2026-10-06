import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { hasCapability } from '@/server/auth/policy';
import { AppError } from '@/server/lib/errors';
import {
  opportunityActionSchema,
  opportunityIdParamSchema,
} from '@/server/modules/opportunities/schemas';
import {
  closeOpportunity,
  getOpportunity,
  matchesForOpportunity,
  publishOpportunity,
} from '@/server/modules/opportunities/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/opportunities/:id` — read one posting, and move it through its lifecycle.
 *
 * `GET` — open postings are public; a DRAFT is visible only to its poster and to a
 * moderator. A draft returns `404` rather than `403`, because an unpublished posting does
 * not need confirming to exist.
 *
 * `GET ?matches=true` — how this posting ranked **for the caller**. There is deliberately
 * no parameter for another person: a rank says something about a candidate, and opinions
 * about people do not belong in a shared endpoint.
 *
 * `PATCH` with `{ action: 'publish' | 'close' }` — the poster only, enforced in the
 * service. Publishing is a separate act from creating, so a posting cannot become visible
 * the moment it is written, and `publishOpportunity()` refuses anything nobody could match.
 */

const getRoute = defineRoute(
  {
    operationId: 'opportunities.get',
    auth: true,
    params: opportunityIdParamSchema,
  },
  async ({ auth, db, request, params, requestId }) => {
    const opportunity = await getOpportunity(db, params.id);

    if (opportunity.status === 'DRAFT' && opportunity.postedBy !== auth.userId) {
      const isModerator = hasCapability(auth, 'moderation:manage');
      if (!isModerator) throw AppError.notFound('Opportunity');
    }

    const url = new URL(request.url);
    if (url.searchParams.get('matches') === 'true') {
      const rows = await matchesForOpportunity(db, auth.userId, params.id);
      return dataResponse({ data: rows, meta: { total: rows.length } }, 200, requestId);
    }

    return dataResponse({ data: opportunity }, 200, requestId);
  },
);

const patchRoute = defineRoute(
  {
    operationId: 'opportunities.update',
    auth: requires('opportunities:create'),
    params: opportunityIdParamSchema,
  },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(opportunityActionSchema, request);

    const row =
      body.action === 'publish'
        ? await publishOpportunity(db, auth.userId, params.id)
        : await closeOpportunity(db, auth.userId, params.id);

    return dataResponse({ data: row }, 200, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const PATCH = handlerFor(patchRoute);