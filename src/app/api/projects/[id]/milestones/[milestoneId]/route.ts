import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse, noContentResponse } from '@/server/http/respond';
import { isSuperuser } from '@/server/auth/policy';
import { milestoneIdParamSchema, updateMilestoneSchema } from '@/server/modules/projects/schemas';
import { deleteMilestone, updateMilestone } from '@/server/modules/projects/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/projects/:id/milestones/:milestoneId`
 *
 * Status changes go through the transition map in `state-machine.ts`, and the
 * requested progress must be consistent with the target status. Both failures return
 * an explanatory `409`/`422`, because the usual cause of a rejected update is a UI
 * that does not explain the state machine.
 */

const patchRoute = defineRoute(
  { operationId: 'projects.milestones.update', auth: requires('projects:write:own'), params: milestoneIdParamSchema },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(updateMilestoneSchema, request);
    const milestone = await updateMilestone(
      db,
      params.id,
      params.milestoneId,
      { userId: auth.userId, isAdmin: isSuperuser(auth) },
      body,
      { requestId },
    );
    return dataResponse({ data: milestone }, 200, requestId);
  },
);

const deleteRoute = defineRoute(
  { operationId: 'projects.milestones.delete', auth: requires('projects:write:own'), params: milestoneIdParamSchema },
  async ({ auth, db, params, requestId }) => {
    await deleteMilestone(
      db,
      params.id,
      params.milestoneId,
      { userId: auth.userId, isAdmin: isSuperuser(auth) },
      { requestId },
    );
    return noContentResponse(requestId);
  },
);

export const PATCH = handlerFor(patchRoute);
export const DELETE = handlerFor(deleteRoute);