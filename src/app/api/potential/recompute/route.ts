import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { generateAssessment, toAssessmentResponse } from '@/server/modules/potential/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/potential/recompute` — compute or refresh the caller's assessment.
 *
 * Idempotent on unchanged data: `generateAssessment` compares `evidenceSnapshotHash` and
 * returns the existing assessment without writing. So a client retrying after a timeout
 * cannot fill the assessment history with duplicates, and the `201` / `200` distinction
 * tells it whether anything happened.
 *
 * `?force=true` recomputes regardless. It exists for the engine-version bump case and for
 * debugging, and it is a query parameter rather than a body field so it cannot be set by
 * an over-eager client integration by accident.
 */

const postRoute = defineRoute(
  { operationId: 'potential.recompute', auth: requires('ai:query') },
  async ({ auth, db, url, requestId }) => {
    const force = url.searchParams.get('force') === 'true';

    const result = await generateAssessment(db, auth.userId, { force });

    return dataResponse(
      {
        data: await toAssessmentResponse(db, result.assessment),
        meta: { created: result.created, engineVersion: result.assessment.engineVersion },
      },
      result.created ? 201 : 200,
      requestId,
    );
  },
);

export const POST = handlerFor(postRoute);
