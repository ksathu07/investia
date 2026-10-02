import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { updatePrivacySchema } from '@/server/modules/profile/schemas';
import { getPrivacy, updatePrivacy } from '@/server/modules/profile/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/profiles/privacy` — the per-section visibility matrix.
 *
 * `CONTACT` is PRIVATE by default and every section resolves to a default when no
 * row exists, so deleting a row cannot accidentally expose a section.
 */

const getRoute = defineRoute(
  { operationId: 'profile.privacy.get', auth: true },
  async ({ auth, db }) => dataResponse({ data: await getPrivacy(db, auth.userId) }, 200),
);

const putRoute = defineRoute(
  { operationId: 'profile.privacy.update', auth: requires('profile:write:self') },
  async ({ auth, db, request }) => {
    const body = await validateJsonBody(updatePrivacySchema, request);
    return dataResponse({ data: await updatePrivacy(db, auth.userId, body.sections) }, 200);
  },
);

export const GET = handlerFor(getRoute);
export const PUT = handlerFor(putRoute);