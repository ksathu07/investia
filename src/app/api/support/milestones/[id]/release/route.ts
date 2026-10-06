import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { supportMilestoneIdParamSchema } from '@/server/modules/support/schemas';
import { releaseMilestone } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/support/milestones/:id/release` — move the money.
 *
 * Requires `moderation:manage` **and** passes every check in `assertReleaseAllowed()`:
 * the milestone must be `VERIFIED` (never merely self-declared complete), a payment
 * provider must be connected, and any linked project milestone and evidence must themselves
 * be verified.
 *
 * This is the single most consequential endpoint in the support system, so every
 * precondition is re-checked here rather than trusted from the milestone's current state.
 */

const postRoute = defineRoute(
  {
    operationId: 'support.milestones.release',
    auth: requires('moderation:manage'),
    params: supportMilestoneIdParamSchema,
  },
  async ({ auth, db, params, requestId }) =>
    dataResponse({ data: await releaseMilestone(db, auth.userId, params.id) }, 200, requestId),
);

export const POST = handlerFor(postRoute);