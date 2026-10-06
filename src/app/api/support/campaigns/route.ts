import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { desc, eq } from 'drizzle-orm';
import { supportCampaigns } from '@/server/db/schema/support';
import { createCampaignSchema } from '@/server/modules/support/schemas';
import { createCampaign, listPublicCampaigns } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/support/campaigns` — browse and raise support campaigns.
 *
 * `GET` with no scope returns **public campaigns only**: approved, published, and
 * carrying the required risk disclosure. The service enforces the disclosure check, so
 * there is no way to reach a campaign through this endpoint that a supporter should not
 * see.
 *
 * `GET ?scope=mine` returns the caller's own campaigns including drafts and unpublished
 * ones. That is the only way to see something you have not published yet.
 *
 * `POST` raises a campaign. It starts `PENDING` and non-public: publishing requires a
 * reviewer, because a campaign carrying money is not something anybody should be able to
 * make visible unilaterally.
 */

const getRoute = defineRoute(
  { operationId: 'support.campaigns.list', auth: true },
  async ({ auth, db, request, requestId }) => {
    const scope = new URL(request.url).searchParams.get('scope');

    if (scope === 'mine') {
      const rows = await db
        .select()
        .from(supportCampaigns)
        .where(eq(supportCampaigns.ownerId, auth.userId))
        .orderBy(desc(supportCampaigns.createdAt));
      return dataResponse({ data: rows, meta: { total: rows.length } }, 200, requestId);
    }

    const rows = await listPublicCampaigns(db);
    return dataResponse({ data: rows, meta: { total: rows.length } }, 200, requestId);
  },
);

const postRoute = defineRoute(
  { operationId: 'support.campaigns.create', auth: requires('support:create') },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(createCampaignSchema, request);
    const row = await createCampaign(db, auth.userId, body, { requestId });
    return createdResponse({ data: row }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);