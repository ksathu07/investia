import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { reviewCampaign } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/admin/support/campaigns/:id/review` — approve or reject a pending campaign.
 *
 * One verb, one body, two possible outcomes. There is no separate "publish" call:
 * approving is what makes a campaign visible, because a second verb would create a state
 * where a campaign has been judged fit and still is not visible, and the gap between those
 * two things is where nobody is responsible for the delay.
 *
 * A rejection requires a note the creator can act on. A rejection that says nothing leaves
 * the only person who can fix it with no idea what to fix.
 *
 * The service refuses the campaign's own owner even when they hold `support:review`, so
 * this route deliberately does not pretend to be the thing that enforces it.
 */

const REVIEW_PARAMS = z.object({ id: z.string().uuid('Invalid campaign id') });

const REVIEW_BODY = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    note: z.string().trim().max(2_000).nullish(),
  })
  .strict()
  .refine((value) => value.decision !== 'REJECT' || (value.note?.length ?? 0) > 0, {
    message: 'A rejection needs a note the creator can act on',
    path: ['note'],
  });

const postRoute = defineRoute(
  { operationId: 'admin.support.campaigns.review', auth: requires('support:review'), params: REVIEW_PARAMS },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(REVIEW_BODY, request);
    const row = await reviewCampaign(db, auth.userId, params.id, {
      decision: body.decision,
      note: body.note ?? null,
      requestId,
    });
    return dataResponse({ data: row }, 200, requestId);
  },
);

export const POST = handlerFor(postRoute);