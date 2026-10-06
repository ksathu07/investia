import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { upsertMentorProfileSchema } from '@/server/modules/mentors/schemas';
import { getMentorProfile, upsertMentorProfile } from '@/server/modules/mentors/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/mentors` — the caller's own mentor profile.
 *
 * Mentor-scoped only, and there is no `:id`: a mentor profile is not addressable by anyone
 * but its owner. **Discovery lives at `/api/mentors/suggestions`** — putting it here
 * would mean one route serving two different roles with two different capabilities, and
 * the weaker of the two gates would end up governing both.
 *
 * No write path accepts a reputation field. `activeMenteeCount`, `completedSessionCount`,
 * `averageRating` and `ratingCount` are derived by `recomputeMentorStats()` from real
 * sessions and feedback; accepting them here would let anyone mint a reputation by typing
 * a number.
 */

const getRoute = defineRoute(
  { operationId: 'mentors.get', auth: requires('mentor:manage:own') },
  async ({ auth, db, requestId }) => {
    const profile = await getMentorProfile(db, auth.userId);
    // `null` rather than 404: "you are not a mentor" is a normal state, not a missing
    // resource, and the client needs to tell it apart from a failed lookup.
    return dataResponse({ data: profile }, 200, requestId);
  },
);

const putRoute = defineRoute(
  { operationId: 'mentors.upsert', auth: requires('mentor:manage:own') },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(upsertMentorProfileSchema, request);
    const profile = await upsertMentorProfile(db, auth.userId, body, { requestId });
    return createdResponse({ data: profile }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const PUT = handlerFor(putRoute);