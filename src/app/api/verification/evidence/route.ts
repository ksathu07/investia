import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody, validateQuery } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { isSuperuser } from '@/server/auth/policy';
import { buildPageMeta } from '@/server/lib/pagination';
import {
  createEvidenceSchema,
  listEvidenceQuerySchema,
} from '@/server/modules/verification/schemas';
import { createEvidence, listEvidence } from '@/server/modules/verification/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/verification/evidence` — attach and inspect evidence.
 *
 * `POST` resolves the claim through an explicit ownership query before inserting,
 * because `evidence` is polymorphic and the database cannot enforce that the subject
 * exists or belongs to the author. A claim the caller cannot see returns `404`, so
 * the endpoint never confirms that someone else's record exists.
 *
 * The request schema has **no** `strength` or `verificationStatus` field: both are
 * derived, and accepting them would let a user assert their own evidence quality.
 */

const getRoute = defineRoute(
  { operationId: 'verification.evidence.list', auth: requires('verification:read') },
  async ({ auth, db, request }) => {
    const query = validateQuery(listEvidenceQuerySchema, request);
    const { rows, total } = await listEvidence(db, auth.userId, query);
    return dataResponse(
      { data: rows, meta: buildPageMeta(total, query.page, query.pageSize) },
      200,
    );
  },
);

const postRoute = defineRoute(
  { operationId: 'verification.evidence.create', auth: requires('verification:submit') },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(createEvidenceSchema, request);
    const row = await createEvidence(
      db,
      { userId: auth.userId, isAdmin: isSuperuser(auth) },
      body,
      { requestId },
    );
    return createdResponse({ data: row }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);