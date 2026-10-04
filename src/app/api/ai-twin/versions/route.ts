import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { AppError } from '@/server/lib/errors';
import { twinVersionSummarySchema } from '@/server/modules/ai-twin/schemas';
import { getCurrentTwin, listTwinVersions } from '@/server/modules/ai-twin/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/ai-twin/versions` — the caller's twin version history.
 *
 * This exists so "how has my profile changed?" is answerable as a diff rather than a
 * guess. Each entry is a complete, immutable snapshot, so two versions can be compared
 * directly; nothing is recomputed at read time, which is what makes an old version still
 * meaningful after the underlying data has moved on.
 *
 * Narrative text is omitted here. A version list is for comparing shape and counts, and
 * shipping a paragraph per version would make the response large for no benefit.
 */

const getRoute = defineRoute(
  { operationId: 'ai-twin.versions', auth: requires('ai:query') },
  async ({ auth, db, requestId }) => {
    const versions = await listTwinVersions(db, auth.userId);

    if (versions.length === 0) {
      throw AppError.notFound('AI Twin versions');
    }

    const current = await getCurrentTwin(db, auth.userId);
    const rows = versions.map((twin) =>
      twinVersionSummarySchema.parse({
        id: twin.id,
        version: twin.version,
        contextHash: twin.contextHash,
        confidence: twin.confidence,
        evidenceCount: twin.evidenceCount,
        generatedAt: twin.generatedAt.toISOString(),
        isCurrent: current?.id === twin.id,
      }),
    );

    return dataResponse({ data: rows, meta: { total: rows.length } }, 200, requestId);
  },
);

export const GET = handlerFor(getRoute);
