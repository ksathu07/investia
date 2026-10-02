import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { updateProfileSchema } from '@/server/modules/profile/schemas';
import { getCompletion, updateProfile } from '@/server/modules/profile/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/profiles` — the authenticated user's own profile.
 *
 * `GET` returns the private view: identity, the privacy matrix and the derived
 * completion breakdown.
 *
 * `PATCH` applies a partial update. Omitted fields are untouched; `null` clears a
 * field. Both semantics are supported deliberately, because a form that wants to
 * clear "current focus" needs to distinguish "not sent" from "send null".
 *
 * There is no userId in the path or body — ownership comes from the session, so
 * there is no identifier here that could be tampered with to edit somebody else.
 */

const getRoute = defineRoute(
  { operationId: 'profile.get', auth: true },
  async ({ auth, db }) => {
    const completion = await getCompletion(db, auth.userId);
    const { getPrivacy } = await import('@/server/modules/profile/service');
    const privacy = await getPrivacy(db, auth.userId);
    return dataResponse({ data: { ...auth, privacy, completion } }, 200);
  },
);

const patchRoute = defineRoute(
  { operationId: 'profile.update', auth: requires('profile:write:self') },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(updateProfileSchema, request);
    const result = await updateProfile(db, auth.userId, body, { requestId });
    return dataResponse({ data: result }, 200, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const PATCH = handlerFor(patchRoute);