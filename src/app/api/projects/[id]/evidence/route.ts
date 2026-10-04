import { eq } from 'drizzle-orm';
import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { isSuperuser } from '@/server/auth/policy';
import { projectIdParamSchema } from '@/server/modules/projects/schemas';
import { projectMilestones } from '@/server/db/schema/projects';
import { createProjectEvidenceSchema } from '@/server/modules/verification/schemas';
import { createEvidence, getClaimTrust } from '@/server/modules/verification/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/projects/:id/evidence` — evidence and trust for a project.
 *
 * `GET`  returns the derived trust view: level, rationale, the decision ledger and
 *        the evidence counts. The rationale is part of the payload on purpose — the
 *        platform's claim is that a trust level can be explained, so the explanation
 *        travels with the number.
 * `POST` attaches evidence. Project contributors may corroborate work they did, but
 *        only the owner or an admin can change the project's own trust level.
 */

const getRoute = defineRoute(
  { operationId: 'projects.evidence.get', params: projectIdParamSchema },
  async ({ db, params }) => {
    const trust = await getClaimTrust(db, 'PROJECT', params.id);

    const milestones = await db
      .select({ id: projectMilestones.id, title: projectMilestones.title })
      .from(projectMilestones)
      .where(eq(projectMilestones.projectId, params.id));

    const milestoneTrust = await Promise.all(
      milestones.map((milestone) => getClaimTrust(db, 'MILESTONE', milestone.id)),
    );

    return dataResponse(
      {
        data: {
          project: trust,
          milestones: milestones.map((milestone, index) => ({
            milestone: { id: milestone.id, title: milestone.title },
            trust: milestoneTrust[index],
          })),
        },
      },
      200,
    );
  },
);

const postRoute = defineRoute(
  { operationId: 'projects.evidence.create', auth: requires('verification:submit'), params: projectIdParamSchema },
  async ({ auth, db, request, params, requestId }) => {
    // `subjectType`/`subjectId` are absent from the body schema entirely: the path is
    // authoritative for the project, so a body claiming a different subject is a 422
    // rather than a silent mismatch.
    const body = await validateJsonBody(createProjectEvidenceSchema, request);

    const row = await createEvidence(
      db,
      { userId: auth.userId, isAdmin: isSuperuser(auth) },
      { ...body, subjectType: 'PROJECT', subjectId: params.id },
      { requestId },
    );
    return dataResponse({ data: row }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);