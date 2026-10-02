import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody, validateQuery } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { buildPageMeta } from '@/server/lib/pagination';
import { listSkillsQuerySchema, proposeSkillSchema } from '@/server/modules/skills/schemas';
import { listSkills, proposeSkill } from '@/server/modules/skills/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/skills` — the shared taxonomy.
 *
 * `GET` returns only APPROVED skills: proposals are not part of the public vocabulary,
 * because an unmoderated taxonomy would corrupt every join in the system.
 *
 * `POST` creates a *proposal* with `isApproved = false`. Approval is an admin action
 * (Phase 11), so a user can suggest a skill without polluting shared data.
 */

const getRoute = defineRoute({ operationId: 'skills.list' }, async ({ request, db }) => {
  const query = validateQuery(listSkillsQuerySchema, request);
  const { rows, total } = await listSkills(db, query);
  return dataResponse(
    { data: rows, meta: buildPageMeta(total, query.page, query.pageSize) },
    200,
  );
});

const postRoute = defineRoute(
  { operationId: 'skills.propose', auth: requires('skills:propose') },
  async ({ auth, db, request }) => {
    const body = await validateJsonBody(proposeSkillSchema, request);
    const skill = await proposeSkill(db, auth.userId, body);
    return createdResponse({ data: { ...skill, isApproved: false } }, 201);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);