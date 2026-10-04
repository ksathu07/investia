import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { AppError } from '@/server/lib/errors';
import { getLatestAssessment, toAssessmentResponse } from '@/server/modules/potential/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/potential` — the caller's assessment.
 *
 * Read-only, self-scoped, requires `ai:query`. No `:id` parameter: an assessment is a
 * person's measured profile, and there is no reason for it to be addressable by anyone but
 * its owner.
 *
 * The payload carries every dimension, its full formula, its limitations, the recognised
 * patterns with their counter-evidence, and `isAdvisory: true` as a literal. What it does
 * **not** carry is any composite score — there is no such number, and
 * `potentialAssessmentResponseSchema` has no field that could hold one.
 *
 * `404` rather than an empty object when nothing has been computed: "you have no
 * assessment" and "your assessment found nothing" need different handling.
 */

const getRoute = defineRoute(
  { operationId: 'potential.get', auth: requires('ai:query') },
  async ({ auth, db, requestId }) => {
    const assessment = await getLatestAssessment(db, auth.userId);

    if (!assessment) {
      throw AppError.notFound('Potential assessment — compute one first');
    }

    return dataResponse(
      { data: await toAssessmentResponse(db, assessment) },
      200,
      requestId,
    );
  },
);

export const GET = handlerFor(getRoute);
