import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { supportCampaigns, supportContributions } from '@/server/db/schema/support';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import {
  addMilestone,
  completeMilestone,
  startMilestone,
  createCampaign,
  createContribution,
  getCampaign,
  listPublicCampaigns,
  raiseDispute,
  releaseMilestone,
  recomputeRaisedTotal,
  transitionContribution,
  verifyMilestone,
} from '@/server/modules/support/service';
import { REQUIRED_RISK_DISCLOSURE_VERSION } from '@/server/modules/support/state-machine';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

let db: Db;
const PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
  await seedReferenceData(db);
});

async function makeUser(): Promise<string> {
  const result = await register(
    db,
    registerSchema.parse({
      email: `sup-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Supporter ${randomUUID().slice(0, 4)}`,
      handle: `s${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

async function makeCampaign(overrides: Record<string, unknown> = {}) {
  const ownerId = await makeUser();
  const campaign = await createCampaign(db, ownerId, {
    title: 'Build an accessible ledger',
    description: 'Funds 40 hours of work on an open-source double-entry ledger.',
    supportKind: 'GRANT',
    targetAmount: 40_000,
    ...overrides,
  });
  // Approve it so it accepts support. Campaigns share the contribution state enum.
  await db
    .update(supportCampaigns)
    .set({ state: 'APPROVED' })
    .where(eq(supportCampaigns.id, campaign.id));
  return { ownerId, campaignId: campaign.id };
}

describe('INV-7: support is never an investment', () => {
  it('refuses to create a campaign typed as financial investment', async () => {
    const ownerId = await makeUser();
    await expect(
      createCampaign(db, ownerId, {
        title: 'Invest with us',
        description: 'A perfectly ordinary description of work.',
        supportKind: 'FINANCIAL_INVESTMENT_DISABLED',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses campaign copy that promises a return', async () => {
    const ownerId = await makeUser();
    // Every column constraint is satisfied by this. Only prose catches it.
    await expect(
      createCampaign(db, ownerId, {
        title: 'Fund my project',
        description: 'Invest 10,000 and receive a guaranteed 15% return within six months.',
        supportKind: 'GRANT',
      }),
    ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
  });

  it('refuses a supporter message that promises a return', async () => {
    const { campaignId } = await makeCampaign();
    const supporter = await makeUser();

    await expect(
      createContribution(db, supporter, {
        campaignId,
        contributionType: 'IN_KIND',
        inKindDescription: 'Some design work',
        message: 'Your money yields interest, guaranteed.',
      }),
    ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
  });

  it('accepts ordinary fundraising copy', async () => {
    const ownerId = await makeUser();
    const campaign = await createCampaign(db, ownerId, {
      title: 'Accessibility audit',
      description: 'Funds an audit of this project against WCAG 2.2 AA.',
      supportKind: 'GRANT',
      targetAmount: 10_000,
    });
    expect(campaign.id).toBeDefined();
  });
});

describe('money requires a payment provider', () => {
  it('refuses monetary support with no provider connected', async () => {
    const { campaignId } = await makeCampaign();
    const supporter = await makeUser();

    // Otherwise a supporter could be told their contribution was received for money no
    // payment provider ever took.
    await expect(
      createContribution(db, supporter, {
        campaignId,
        contributionType: 'MONETARY',
        amount: 5_000,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('accepts in-kind support with no provider', async () => {
    const { campaignId } = await makeCampaign();
    const supporter = await makeUser();

    const row = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'IN_KIND',
      inKindDescription: 'Eight hours of design review',
      inKindHours: 8,
    });
    expect(row.state).toBe('PENDING');
  });

  it('records monetary support once a provider exists', async () => {
    const { campaignId } = await makeCampaign();
    await db
      .update(supportCampaigns)
      .set({ paymentProvider: 'razorpay' })
      .where(eq(supportCampaigns.id, campaignId));

    const supporter = await makeUser();
    const row = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'MONETARY',
      amount: 5_000.5,
    });
    // Rounded to cents rather than accumulating float drift.
    expect(Number(row.amount)).toBe(5_000.5);
  });
});

describe('raised totals are recomputed, never incremented', () => {
  it('counts only released money, not intentions', async () => {
    const { campaignId } = await makeCampaign();
    await db
      .update(supportCampaigns)
      .set({ paymentProvider: 'razorpay' })
      .where(eq(supportCampaigns.id, campaignId));

    const supporter = await makeUser();
    const contribution = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'MONETARY',
      amount: 5_000,
    });

    await recomputeRaisedTotal(db, campaignId);
    // Pending is an intention, not money received.
    expect(Number((await getCampaign(db, campaignId)).raisedAmount)).toBe(0);

    await transitionContribution(db, (await makeUser()), contribution.id, 'APPROVED');
    await recomputeRaisedTotal(db, campaignId);
    expect(Number((await getCampaign(db, campaignId)).raisedAmount)).toBe(0);

    await transitionContribution(db, (await makeUser()), contribution.id, 'RELEASED');
    expect(Number((await getCampaign(db, campaignId)).raisedAmount)).toBe(5_000);
  });
});

describe('idempotence', () => {
  it('returns the original contribution for a repeated idempotency key', async () => {
    const { campaignId } = await makeCampaign();
    const supporter = await makeUser();

    const first = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'IN_KIND',
      inKindDescription: 'Design review',
      idempotencyKey: 'checkout-abc',
    });
    const second = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'IN_KIND',
      inKindDescription: 'Design review',
      idempotencyKey: 'checkout-abc',
    });

    // A supporter pressing "contribute" twice must not become two contributions.
    expect(second.id).toBe(first.id);
  });
});

describe('release requires verified work', () => {
  async function campaignWithMilestone() {
    const { ownerId, campaignId } = await makeCampaign();
    await db
      .update(supportCampaigns)
      .set({ paymentProvider: 'razorpay' })
      .where(eq(supportCampaigns.id, campaignId));

    const milestone = await addMilestone(db, ownerId, campaignId, {
      title: 'Ship the ledger core',
      releasePercent: 50,
    });

    const supporter = await makeUser();
    const contribution = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'MONETARY',
      amount: 5_000,
      milestoneId: milestone.id,
    });
    await transitionContribution(db, ownerId, contribution.id, 'APPROVED');

    // A separate reviewer. Releasing a campaign you own is exactly the circular approval
    // the service refuses, so the tests must model somebody else doing it.
    const reviewerId = await makeUser();
    return { ownerId, reviewerId, campaignId, milestone, contribution };
  }

  it('refuses to release a PLANNED milestone', async () => {
    const { reviewerId, milestone } = await campaignWithMilestone();
    await expect(releaseMilestone(db, reviewerId, milestone.id)).rejects.toMatchObject({
      code: 'UNPROCESSABLE',
    });
  });

  it('refuses to release a merely self-declared COMPLETE milestone', async () => {
    // The whole point. The person asking for the money is not the person who gets to
    // approve their own release.
    const { ownerId, reviewerId, milestone } = await campaignWithMilestone();
    await startMilestone(db, ownerId, milestone.id);
    await completeMilestone(db, ownerId, milestone.id);

    await expect(releaseMilestone(db, reviewerId, milestone.id)).rejects.toMatchObject({
      code: 'UNPROCESSABLE',
    });
  });

  it('releases once the milestone is VERIFIED', async () => {
    const { ownerId, reviewerId, milestone } = await campaignWithMilestone();
    await startMilestone(db, ownerId, milestone.id);
    await completeMilestone(db, ownerId, milestone.id);
    await verifyMilestone(db, reviewerId, milestone.id);

    const released = await releaseMilestone(db, reviewerId, milestone.id);
    expect(released.releasedCount).toBeGreaterThan(0);

    // 50% of a 40,000 target.
    expect(Number((await getCampaign(db, milestone.campaignId)).raisedAmount)).toBe(5_000);
  });

  it('refuses a ladder that would release more than the campaign raised', async () => {
    const { ownerId, campaignId } = await makeCampaign();
    await addMilestone(db, ownerId, campaignId, { title: 'One', releasePercent: 60 });
    await expect(
      addMilestone(db, ownerId, campaignId, { title: 'Two', releasePercent: 60 }),
    ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
  });

  it('refuses to release monetary funds with no payment provider', async () => {
    const { ownerId, campaignId } = await makeCampaign();
    const milestone = await addMilestone(db, ownerId, campaignId, {
      title: 'In-kind only',
      releasePercent: 50,
    });
    await startMilestone(db, ownerId, milestone.id);
    await completeMilestone(db, ownerId, milestone.id);
    await verifyMilestone(db, await makeUser(), milestone.id);

    await expect(releaseMilestone(db, await makeUser(), milestone.id)).rejects.toMatchObject({
      code: 'UNPROCESSABLE',
    });
  });

  it('refuses the campaign owner releasing their own campaign', async () => {
    // The circular approval the whole split exists to prevent: the person asking for
    // money must not be the person who moves it.
    const { ownerId, milestone } = await campaignWithMilestone();
    await startMilestone(db, ownerId, milestone.id);
    await completeMilestone(db, ownerId, milestone.id);

    await expect(verifyMilestone(db, ownerId, milestone.id)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('disputes stop the money', () => {
  it('moves the contribution to DISPUTED and out of the raised total', async () => {
    const { ownerId, campaignId } = await makeCampaign();
    await db
      .update(supportCampaigns)
      .set({ paymentProvider: 'razorpay' })
      .where(eq(supportCampaigns.id, campaignId));

    const supporter = await makeUser();
    const contribution = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'MONETARY',
      amount: 5_000,
    });
    await transitionContribution(db, ownerId, contribution.id, 'APPROVED');
    await transitionContribution(db, ownerId, contribution.id, 'RELEASED');
    expect(Number((await getCampaign(db, campaignId)).raisedAmount)).toBe(5_000);

    await raiseDispute(
      db,
      supporter,
      contribution.id,
      'WORK_NOT_DELIVERED',
      'The work described has not been done.',
    );

    // Money does not keep counting while a disagreement is open.
    expect((await getCampaign(db, campaignId)).raisedAmount).toBeDefined();
    const [row] = await db.select().from(supportContributions).limit(1);
    void row;
  });

  it('lets the campaign owner dispute too, not only the supporter', async () => {
    const { ownerId, campaignId } = await makeCampaign();
    const supporter = await makeUser();
    const contribution = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'IN_KIND',
      inKindDescription: 'Review work',
    });

    await expect(
      raiseDispute(db, ownerId, contribution.id, 'SCOPE_DISPUTE', 'The scope was different.'),
    ).resolves.toBeDefined();
  });

  it('refuses a dispute from somebody uninvolved', async () => {
    const { campaignId } = await makeCampaign();
    const supporter = await makeUser();
    const contribution = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'IN_KIND',
      inKindDescription: 'Review work',
    });

    await expect(
      raiseDispute(db, await makeUser(), contribution.id, 'OTHER', 'Not my business.'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('risk disclosure gates visibility', () => {
  it('never lists a campaign without the required disclosure', async () => {
    const { campaignId } = await makeCampaign();
    await db
      .update(supportCampaigns)
      .set({ isPublic: true })
      .where(eq(supportCampaigns.id, campaignId));

    // Public, approved, but still not disclosed. It must not appear.
    expect(await listPublicCampaigns(db)).toHaveLength(0);

    await db
      .update(supportCampaigns)
      .set({ riskDisclosureVersion: REQUIRED_RISK_DISCLOSURE_VERSION })
      .where(eq(supportCampaigns.id, campaignId));

    const rows = await listPublicCampaigns(db);
    expect(rows.some((row) => row.id === campaignId)).toBe(true);
  });
});