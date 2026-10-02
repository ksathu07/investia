import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { isSuperuser } from '@/server/auth/policy';
import { projectIdParamSchema, reorderMilestonesSchema } from '@/server/modules/projects/schemas';
import { reorderMilestones } from '@/server/modules/projects/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/projects/:id/milestones/reorder`
 *
 * The id list must contain every milestone of the project exactly once. Partial
 * reordering is rejected rather than silently interpreted, because a partial list is
 * ambiguous: it could mean "move these to the front" or "these positions, relative to
 * the rest".
 */

const route = defineRoute(
  { operationId: 'projects.milestones.reorder', auth: requires('projects:write:own'), params: projectIdParamSchema },
  async ({ auth, db, request, params }) => {
    const body = await validateJsonBody(reorderMilestonesSchema, request);
    await reorderMilestones(
      db,
      params.id,
      body.milestoneIds,
      { userId: auth.userId, isAdmin: isSuperuser(auth) },
    );
    return dataResponse({ ok: true }, 200);
  },
);

export const POST = handlerFor(route);