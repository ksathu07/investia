import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { generateTwin, toTwinResponse } from '@/server/modules/ai-twin/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/ai-twin/regenerate` — build or refresh the caller's twin.
 *
 * Safe to call repeatedly and cheap when nothing changed: `generateTwin` compares
 * `contextHash` and returns the existing version without writing anything. So this
 * endpoint is a "make sure it is current" operation, not "force a new version" — which
 * matters, because a client retrying on a timeout must not fill the version history with
 * duplicates of an unchanged profile.
 *
 * Requires `ai:query` to read and `ai:query` is what the twin is for; generation is
 * idempotent and cheap offline, so it is not treated as an expensive mutation. The rate
 * limiter still applies, because a caller in a loop would otherwise generate unbounded
 * database reads.
 *
 * The response reports `created`, so a client can tell a real rebuild from a no-op.
 */

const postRoute = defineRoute(
  { operationId: 'ai-twin.regenerate', auth: requires('ai:query') },
  async ({ auth, db, requestId }) => {
    const result = await generateTwin(db, auth.userId);

    return dataResponse(
      {
        data: toTwinResponse(result.twin),
        meta: {
          // `false` means the profile had not changed and the existing twin was reused.
          created: result.created,
          degraded: result.degraded,
        },
      },
      result.created ? 201 : 200,
      requestId,
    );
  },
);

export const POST = handlerFor(postRoute);
