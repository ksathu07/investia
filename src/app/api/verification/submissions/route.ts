import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody, validateQuery } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { hasCapability, isSuperuser } from '@/server/auth/policy';
import { buildPageMeta } from '@/server/lib/pagination';
import {
  listSubmissionsQuerySchema,
  submitVerificationSchema,
} from '@/server/modules/verification/schemas';
import {
  canReviewClaims,
  listSubmissions,
  submitVerification,
  type VerificationActor,
} from '@/server/modules/verification/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/verification/submissions` — verification requests.
 *
 * `GET ?scope=mine` (default) returns the caller's own requests. `GET ?scope=queue`
 * returns the review queue and requires `verification:review`; it deliberately
 * excludes the reviewer's own claims so they cannot review themselves.
 */

const getRoute = defineRoute(
  { operationId: 'verification.submissions.list', auth: requires('verification:read') },
  async ({ auth, db, request }) => {
    const query = validateQuery(listSubmissionsQuerySchema, request);
    // A reviewer is anyone holding either reviewer capability — most are mentors, not
    // admins, and an organization member reviewing its own former employee is a
    // legitimate reviewer too.
    const reviewer: VerificationActor = {
      userId: auth.userId,
      isAdmin: isSuperuser(auth),
      canReview: hasCapability(auth, 'verification:review'),
      canReviewOwnOrg: hasCapability(auth, 'verification:review:own-org'),
      roles: auth.roles,
    };

    // The queue is only meaningful to a reviewer. Without this check a caller could
    // enumerate other people's claims just by flipping a query parameter.
    if (query.scope === 'queue' && !canReviewClaims(reviewer)) {
      return dataResponse(
        {
          error: {
            code: 'FORBIDDEN',
            message: 'Queue access requires a verification reviewer capability',
          },
        },
        403,
      );
    }

    const { rows, total } = await listSubmissions(db, reviewer, query);
    return dataResponse(
      { data: rows, meta: buildPageMeta(total, query.page, query.pageSize) },
      200,
    );
  },
);

const postRoute = defineRoute(
  { operationId: 'verification.submissions.create', auth: requires('verification:submit') },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(submitVerificationSchema, request);
    const row = await submitVerification(db, auth.userId, body, { requestId });
    return createdResponse({ data: row }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);