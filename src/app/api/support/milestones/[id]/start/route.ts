import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { supportMilestoneIdParamSchema } from '@/server/modules/support/schemas';
import { startMilestone } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/support/milestones/:id/start` — work has begun.
 *
 * Owner-only and releases nothing. Split from `complete` so the lifecycle is legible:
 * PLANNED → IN_PROGRESS → COMPLETE → VERIFIED, with only the last step releasing money.
 */

const postRoute = defineRoute(
  {
    operationId: 'support.milestones.start',
    auth: requires('support:create'),
    params: supportMilestoneIdParamSchema,
  },
  async ({ auth, db, params, requestId }) =>
    dataResponse({ data: await startMilestone(db, auth.userId, params.id) }, 200, requestId),
);

export const POST = handlerFor(postRoute);