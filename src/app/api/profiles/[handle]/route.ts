import { defineRoute, handlerFor } from '@/server/http/route';
import { isSuperuser } from '@/server/auth/policy';
import { dataResponse } from '@/server/http/respond';
import { handleParamSchema } from '@/server/modules/profile/schemas';
import { loadPublicProfile } from '@/server/modules/profile/public-read-model';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/profiles/:handle` — public profile, filtered by the owner's privacy settings.
 *
 * A thin route. The filtering itself lives in `loadPublicProfile`, which the profile *page*
 * also calls — because two implementations of "what may a stranger see" is two chances for
 * one of them to be more generous, and the looser one is the one that ships.
 *
 * Two invariants, both enforced there rather than here:
 *  - the payload is built **section by section**, so a hidden section is absent rather than
 *    sent and declined by the client
 *  - contact details are never part of the public read model at all
 */
const route = defineRoute(
  { operationId: 'profile.public', params: handleParamSchema },
  async ({ params, db, auth }) => {
    const payload = await loadPublicProfile(db, params.handle, {
      userId: auth.userId,
      isAdmin: isSuperuser(auth),
    });
    return dataResponse({ data: payload }, 200);
  },
);

export const GET = handlerFor(route);