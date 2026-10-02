import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse, noContentResponse } from '@/server/http/respond';
import { isSuperuser } from '@/server/auth/policy';
import { projectIdParamSchema, updateProjectSchema } from '@/server/modules/projects/schemas';
import {
  deleteProject,
  getProjectDetail,
  updateProject,
} from '@/server/modules/projects/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/projects/:id`
 *
 * `GET` accepts either a UUID or a slug, and returns the derived health payload so the
 * progress figure on screen is the same figure the server computed.
 *
 * `PATCH`/`DELETE` require ownership (or admin). Membership is deliberately *not*
 * enough: a contributor may add milestones for their own section, but only the owner
 * can rewrite the project's evidence.
 */

const getRoute = defineRoute(
  { operationId: 'projects.get', params: projectIdParamSchema },
  async ({ params, db }) => dataResponse({ data: await getProjectDetail(db, params.id) }, 200),
);

const patchRoute = defineRoute(
  { operationId: 'projects.update', auth: requires('projects:write:own'), params: projectIdParamSchema },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(updateProjectSchema, request);
    const project = await updateProject(
      db,
      params.id,
      { userId: auth.userId, isAdmin: isSuperuser(auth) },
      body,
      { requestId },
    );
    return dataResponse({ data: project }, 200, requestId);
  },
);

const deleteRoute = defineRoute(
  { operationId: 'projects.delete', auth: requires('projects:write:own'), params: projectIdParamSchema },
  async ({ auth, db, params, requestId }) => {
    await deleteProject(
      db,
      params.id,
      { userId: auth.userId, isAdmin: isSuperuser(auth) },
      { requestId },
    );
    return noContentResponse(requestId);
  },
);

export const GET = handlerFor(getRoute);
export const PATCH = handlerFor(patchRoute);
export const DELETE = handlerFor(deleteRoute);