import { defineRoute, handlerFor } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { isSuperuser } from '@/server/auth/policy';
import { and, eq, isNull } from 'drizzle-orm';
import { supportCampaigns, supportContributions } from '@/server/db/schema/support';
import { AppError } from '@/server/lib/errors';
import { campaignIdParamSchema } from '@/server/modules/support/schemas';
import { listCampaignMilestones } from '@/server/modules/support/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/support/campaigns/:id` — one campaign, with its release ladder.
 *
 * Readable by anybody once it is public and approved, and always by its owner. A campaign
 * that is *not* yet public returns `404` rather than `403`, because a draft nobody else
 * should see does not need confirming to exist.
 *
 * The ladder is part of the payload rather than a separate call: a supporter deciding
 * whether to fund something needs to see what the money buys and when it is released,
 * and a supporter who has to make a second request to learn that is a supporter who
 * funds without knowing.
 */

const getRoute = defineRoute(
  {
    operationId: 'support.campaigns.get',
    auth: true,
    params: campaignIdParamSchema,
  },
  async ({ auth, db, params, requestId }) => {
    const [campaign] = await db
      .select()
      .from(supportCampaigns)
      .where(eq(supportCampaigns.id, params.id))
      .limit(1);

    if (!campaign) throw AppError.notFound('Support campaign');

    const isOwner = campaign.ownerId === auth.userId;
    const isVisible =
      campaign.isPublic &&
      campaign.state === 'APPROVED' &&
      campaign.riskDisclosureVersion !== null;

    if (!isOwner && !isVisible && !isSuperuser(auth)) {
      throw AppError.notFound('Support campaign');
    }

    const [milestones, contributionCount] = await Promise.all([
      listCampaignMilestones(db, campaign.id),
      db
        .select({ id: supportContributions.id })
        .from(supportContributions)
        .where(
          and(
            eq(supportContributions.campaignId, campaign.id),
            isNull(supportContributions.cancelledAt),
          ),
        ),
    ]);

    return dataResponse(
      {
        data: {
          ...campaign,
          milestones,
          contributionCount: contributionCount.length,
        },
      },
      200,
      requestId,
    );
  },
);

export const GET = handlerFor(getRoute);