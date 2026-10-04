import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse, noContentResponse } from '@/server/http/respond';
import { hasCapability, isSuperuser } from '@/server/auth/policy';
import { revokeVerificationSchema, recordIdParamSchema } from '@/server/modules/verification/schemas';
import { revokeVerificationRecord } from '@/server/modules/verification/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/verification/records/:recordId/revoke`
 *
 * Revocation is what keeps the trust layer honest over time: a mentor later found
 * to lack the relevant expertise, or a forged document, must be able to *lower* a
 * claim's trust. Because the level is derived from the ledger rather than
 * incremented, revoking an approval automatically reduces the claim — no other
 * bookkeeping is needed.
 *
 * A reason is mandatory. A revocation with no stated cause would be unreviewable.
 */

const route = defineRoute(
  {
    operationId: 'verification.records.revoke',
    auth: requires('verification:review'),
    params: recordIdParamSchema,
  },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(revokeVerificationSchema, request);
    await revokeVerificationRecord(
      db,
      {
        userId: auth.userId,
        isAdmin: isSuperuser(auth),
        canReview: hasCapability(auth, 'verification:review'),
        roles: auth.roles,
      },
      params.recordId,
      body.reason,
      { requestId },
    );
    return noContentResponse(requestId);
  },
);

export const POST = handlerFor(route);
export { dataResponse };