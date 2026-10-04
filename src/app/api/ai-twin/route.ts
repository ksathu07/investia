import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { AppError } from '@/server/lib/errors';
import { getCurrentTwin } from '@/server/modules/ai-twin/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/ai-twin` — the caller's current AI Twin.
 *
 * Read-only, self-scoped, and requires `ai:query`. The twin describes the caller and
 * nobody else: there is no `:id` parameter and no path by which one user could request
 * another's twin, because a person's AI-derived profile is exactly the kind of thing
 * that should not be readable by ID.
 *
 * Returns `404` rather than an empty object when no twin has been generated. An empty
 * payload would be indistinguishable from a twin that found nothing to say, and those
 * two states deserve different handling by the client.
 */

const getRoute = defineRoute(
  { operationId: 'ai-twin.get', auth: requires('ai:query') },
  async ({ auth, db, requestId }) => {
    const { toTwinResponse } = await import('@/server/modules/ai-twin/service');
    const twin = await getCurrentTwin(db, auth.userId);

    if (!twin) {
      throw AppError.notFound('AI Twin — generate one first');
    }

    return dataResponse({ data: toTwinResponse(twin) }, 200, requestId);
  },
);

export const GET = handlerFor(getRoute);
