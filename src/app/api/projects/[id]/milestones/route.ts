import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { isSuperuser } from '@/server/auth/policy';
import { createMilestoneSchema, projectIdParamSchema } from '@/server/modules/projects/schemas';
import { createMilestone, getProjectDetail, loadProjectRow } from '@/server/modules/projects/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/projects/:id/milestones`
 *
 * Milestones are what make project progress measurable, so the list response always
 * includes the recomputed health payload. A client never derives progress itself,
 * which is how "90% complete" claims stay honest.
 */

const getRoute = defineRoute(
  { operationId: 'projects.milestones.list', params: projectIdParamSchema },
  async ({ params, db }) => {
    const project = await loadProjectRow(db, params.id);
    const detail = await getProjectDetail(db, project.id);
    return dataResponse({ data: detail.milestones, health: detail.health }, 200);
  },
);

const postRoute = defineRoute(
  { operationId: 'projects.milestones.create', auth: requires('projects:write:own'), params: projectIdParamSchema },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(createMilestoneSchema, request);
    const milestone = await createMilestone(
      db,
      params.id,
      { userId: auth.userId, isAdmin: isSuperuser(auth) },
      body,
      { requestId },
    );
    return createdResponse({ data: milestone }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);