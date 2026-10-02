import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse, noContentResponse } from '@/server/http/respond';
import { updateUserSkillSchema } from '@/server/modules/skills/schemas';
import { idParamSchema } from '@/server/modules/profile/schemas';
import { removeUserSkill, updateUserSkill } from '@/server/modules/skills/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/user-skills/:id` — update or remove one of the caller's own claims.
 *
 * The service scopes the update by `userId` as well as `id`, so a foreign claim id
 * returns 404 rather than being modified.
 */

const patchRoute = defineRoute(
  { operationId: 'user-skills.update', auth: requires('skills:write:self'), params: idParamSchema },
  async ({ auth, db, request, params }) => {
    const body = await validateJsonBody(updateUserSkillSchema, request);
    const skill = await updateUserSkill(db, auth.userId, params.id, body);
    return dataResponse({ data: skill }, 200);
  },
);

const deleteRoute = defineRoute(
  { operationId: 'user-skills.delete', auth: requires('skills:write:self'), params: idParamSchema },
  async ({ auth, db, params }) => {
    await removeUserSkill(db, auth.userId, params.id);
    return noContentResponse();
  },
);

export const PATCH = handlerFor(patchRoute);
export const DELETE = handlerFor(deleteRoute);