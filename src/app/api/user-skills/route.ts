import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { addUserSkill, listUserSkills } from '@/server/modules/skills/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/user-skills` — the caller's own skill claims.
 *
 * `verificationStatus` is absent from the write schemas: a user declares a level, but
 * only the verification workflow can change the trust level of that claim.
 */

const getRoute = defineRoute(
  { operationId: 'user-skills.list', auth: requires('skills:write:self') },
  async ({ auth, db, url }) => {
    const verifiedOnly = url.searchParams.get('verifiedOnly') === 'true';
    const featuredOnly = url.searchParams.get('featuredOnly') === 'true';
    const skills = await listUserSkills(db, auth.userId, { verifiedOnly, featuredOnly });
    return dataResponse({ data: skills, meta: { total: skills.length } }, 200);
  },
);

const postRoute = defineRoute(
  { operationId: 'user-skills.create', auth: requires('skills:write:self') },
  async ({ auth, db, request }) => {
    const body = await validateJsonBody(createUserSkillSchema, request);
    const skill = await addUserSkill(db, auth.userId, body);
    return createdResponse({ data: skill }, 201);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);
