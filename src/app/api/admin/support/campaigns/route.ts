import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { listPendingCampaigns } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/admin/support/campaigns` — the review queue.
 *
 * The path is under `/api/admin` and the capability is `support:review` because this list
 * exists to answer one question: what is waiting on a decision? Every campaign here is a
 * request for money, described in copy somebody wrote, which makes the queue the one place
 * where an unreviewed item doing visible harm is a realistic outcome.
 *
 * Oldest first. A review queue sorted newest-first buries the oldest request, which is
 * usually the one whose creator is waiting to hear back.
 *
 * There is deliberately no owner-scoped or public equivalent. "Which campaigns have I not
 * been told about yet" is not a question a non-reviewer has standing to ask.
 */

const getRoute = defineRoute(
  { operationId: 'admin.support.campaigns.list', auth: requires('support:review') },
  async ({ db, request, requestId }) => {
    const limitParam = new URL(request.url).searchParams.get('limit');
    const limit = Math.min(Math.max(Number(limitParam ?? 50) || 50, 1), 200);

    const rows = await listPendingCampaigns(db, limit);
    return dataResponse({ data: rows, meta: { total: rows.length } }, 200, requestId);
  },
);

export const GET = handlerFor(getRoute);