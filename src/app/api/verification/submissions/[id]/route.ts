import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse, noContentResponse } from '@/server/http/respond';
import { hasCapability, isSuperuser, type AuthContext } from '@/server/auth/policy';
import {
  decideVerificationSchema,
  verificationIdParamSchema,
} from '@/server/modules/verification/schemas';
import { decideVerification, getSubmission, type VerificationActor } from '@/server/modules/verification/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/verification/submissions/:id` and `/:id/decide`
 *
 * `GET`    — the claimant or a reviewer may read it.
 * `POST`   — withdraw, while the request is still open.
 * `PUT`    — a reviewer's decision. Requires `verification:review`.
 *
 * The decision path enforces three rules that make the trust layer meaningful:
 *  - a reviewer cannot decide their own claim (the layer would be circular),
 *  - a method cannot grant a level above what it can attest to, and
 *  - the resulting trust is *derived from the ledger afterwards*, never assigned.
 */

/**
 * Reviewers and admins may read any request; the claimant may read their own.
 *
 * `canReview` is derived from the `verification:review` capability rather than from
 * the ADMIN role, because most reviewers are mentors and organization members.
 */
const actorOf = (auth: AuthContext): VerificationActor => ({
  userId: auth.userId,
  isAdmin: isSuperuser(auth),
  canReview: hasCapability(auth, 'verification:review'),
  canReviewOwnOrg: hasCapability(auth, 'verification:review:own-org'),
  // Carried so the service can check that the reviewer is entitled to attest with
  // the method they chose — holding `verification:review` does not make a mentor an
  // organization.
  roles: auth.roles,
});

const getRoute = defineRoute(
  { operationId: 'verification.submissions.get', auth: true, params: verificationIdParamSchema },
  async ({ auth, db, params }) =>
    dataResponse(
      { data: await getSubmission(db, actorOf(auth), params.id) },
      200,
    ),
);

const withdrawRoute = defineRoute(
  {
    operationId: 'verification.submissions.withdraw',
    auth: requires('verification:submit'),
    params: verificationIdParamSchema,
  },
  async ({ auth, db, params }) => {
    const { withdrawSubmission } = await import('@/server/modules/verification/service');
    await withdrawSubmission(db, actorOf(auth), params.id);
    return noContentResponse();
  },
);

const decideRoute = defineRoute(
  {
    operationId: 'verification.submissions.decide',
    // Either reviewer capability admits you to the decision endpoint. Gating on
    // `verification:review` alone would lock organizations out of the one decision
    // only they can legitimately make — confirming employment or enrollment.
    auth: { anyOf: ['verification:review', 'verification:review:own-org'] },
    params: verificationIdParamSchema,
  },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(decideVerificationSchema, request);
    const record = await decideVerification(
      db,
      actorOf(auth),
      params.id,
      body,
      { requestId },
    );
    return dataResponse({ data: record }, 200, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(withdrawRoute);
export const PUT = handlerFor(decideRoute);

// Re-exported so the revoke route can share the same params schema.