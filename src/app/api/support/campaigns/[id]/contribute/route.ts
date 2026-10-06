import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { createContributionSchema, campaignIdParamSchema } from '@/server/modules/support/schemas';
import { createContribution } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/support/campaigns/:id/contribute` — commit support to a campaign.
 *
 * The campaign id comes from the path and the body is strictly typed, so a contribution
 * cannot be filed against one campaign while naming another.
 *
 * Two things are decided here rather than at the payment provider:
 *
 *  - **Whether money may be accepted at all.** A campaign with no connected payment
 *    provider refuses monetary support outright rather than recording a contribution it
 *    cannot honour.
 *  - **Idempotence.** An `idempotencyKey` in the body makes a repeat submission return the
 *    original contribution. A supporter who presses "contribute" twice, or a client
 *    retrying on a timeout, must not become two commitments.
 *
 * The contribution lands `PENDING`. It is not received money, and the campaign's raised
 * total does not move until it is approved and released.
 */

const postRoute = defineRoute(
  {
    operationId: 'support.campaigns.contribute',
    auth: requires('support:read'),
    params: campaignIdParamSchema,
  },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(createContributionSchema, request);
    const row = await createContribution(
      db,
      auth.userId,
      { ...body, campaignId: params.id },
      { requestId },
    );
    return dataResponse({ data: row }, 201, requestId);
  },
);

export const POST = handlerFor(postRoute);