import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { supportMilestoneIdParamSchema } from '@/server/modules/support/schemas';
import { completeMilestone } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/support/milestones/:id/complete` — the owner declares the work done.
 *
 * **This releases nothing.** `COMPLETE` is a self-declaration by the person who raised
 * the support; `releaseMilestone()` requires `VERIFIED`, which only a reviewer can set.
 * Keeping the two as separate actions is the mechanism by which the person asking for
 * money is never the person who approves their own release.
 */

const postRoute = defineRoute(
  {
    operationId: 'support.milestones.complete',
    auth: requires('support:create'),
    params: supportMilestoneIdParamSchema,
  },
  async ({ auth, db, params, requestId }) =>
    dataResponse({ data: await completeMilestone(db, auth.userId, params.id) }, 200, requestId),
);

export const POST = handlerFor(postRoute);