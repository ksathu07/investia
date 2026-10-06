import { defineRoute, handlerFor } from '@/server/http/route';
import { validateQuery } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { mentorSuggestionQuerySchema } from '@/server/modules/mentors/schemas';
import { suggestMentors } from '@/server/modules/mentors/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/mentors/suggestions?skills=a,b` — mentors ranked against a stated need.
 *
 * Available to any signed-in user, because asking for help is the whole point and gating
 * discovery behind a mentor capability would exclude exactly the people who need it.
 *
 * Two properties are deliberate:
 *
 *  - **There is no unfiltered list.** Suggestions exist only in response to named skills.
 *    A bare `GET` here returns everything, which would turn this into a scrapable
 *    directory of who is available for mentorship — information nobody consented to
 *    publish in that form.
 *  - **Every suggestion explains itself**, including which requested skills the mentor
 *    does not cover and why an excluded mentor is not on the list. A ranked list with no
 *    reasons is an oracle about a person.
 *
 * Results are always scoped to the caller: nobody can discover on another user's behalf.
 */

const getRoute = defineRoute(
  { operationId: 'mentors.suggestions', auth: true },
  async ({ auth, db, request, requestId }) => {
    const query = validateQuery(mentorSuggestionQuerySchema, request);

    if (query.skills.length === 0) {
      // An empty list is not "every mentor" — it is an incomplete request.
      return dataResponse(
        {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Name at least one skill you want help with',
          },
        },
        422,
        requestId,
      );
    }

    const matches = await suggestMentors(db, auth.userId, query.skills);
    return dataResponse({ data: matches, meta: { total: matches.length } }, 200, requestId);
  },
);

export const GET = handlerFor(getRoute);