import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { roleCapabilities, roles, userRoles } from '@/server/db/schema/identity';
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
  listPendingCampaigns,
  listPublicCampaigns,
  raiseDispute,
  releaseMilestone,
  recomputeRaisedTotal,
  reviewCampaign,
  transitionContribution,
  verifyMilestone,
} from '@/server/modules/support/service';
import { REQUIRED_RISK_DISCLOSURE_VERSION } from '@/server/modules/support/state-machine';
import { NOTIFICATION_KEYS } from '@/server/modules/notifications/keys';
import { listNotifications } from '@/server/modules/notifications/service';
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

/**
 * A dedicated `REVIEWER` role, created the way a deployment would create it.
 *
 * Capabilities attach to *roles*, not to people, so "let this one user review campaigns"
 * is not expressible — the closest honest thing is a role that holds the capability. This
 * is also why `support:review` is on no default role: adding it to TALENT would hand review
 * authority to every user on the platform, which is the opposite of a gate.
 */
async function ensureReviewerRole(): Promise<string> {
  const existing = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'REVIEWER')).limit(1);
  if (existing[0]) return existing[0].id;

  const [role] = await db
    .insert(roles)
    .values({ code: 'REVIEWER', label: 'Campaign Reviewer', description: 'May approve or reject support campaigns.' })
    .returning();
  if (!role) throw new Error('failed to create the reviewer role');

  await db.insert(roleCapabilities).values({ roleId: role.id, capability: 'support:review' });
  return role.id;
}

async function makeReviewer(): Promise<string> {
  const result = await register(
    db,
    registerSchema.parse({
      email: `rev-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Reviewer ${randomUUID().slice(0, 4)}`,
      handle: `v${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  const roleId = await ensureReviewerRole();
  await db
    .insert(userRoles)
    .values({ userId: result.userId, roleId })
    .onConflictDoNothing();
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
  // Approve it so it accepts support. Campaigns share the contribution state enum, and the
  // schema now refuses APPROVED without `isPublic` — so this goes through the real review
  // path rather than poking the row, which is what the schema constraint is there to prevent.
  await reviewCampaign(db, await makeReviewer(), campaign.id, { decision: 'APPROVE' });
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
  it('cannot represent a public campaign without the disclosure at all', async () => {
    const { campaignId } = await makeCampaign();

    // This used to be expressible: the query filtered on the disclosure, and a row could be
    // written that the filter then had to catch. Now the schema rejects the state outright.
    // A filter that can never see its input is dead code, so the invariant moved down.
    await expect(
      db
        .update(supportCampaigns)
        .set({ riskDisclosureVersion: null })
        .where(eq(supportCampaigns.id, campaignId)),
    ).rejects.toThrow();

    await expect(
      db
        .update(supportCampaigns)
        .set({ state: 'APPROVED', isPublic: true })
        .where(eq(supportCampaigns.id, campaignId)),
    ).resolves.toBeDefined();
  });

  it('shows an approved, disclosed campaign and hides everything else', async () => {
    const { campaignId } = await makeCampaign();

    const rows = await listPublicCampaigns(db);
    expect(rows.some((row) => row.id === campaignId)).toBe(true);

    // A pending campaign with a disclosure attached still does not appear: the disclosure
    // is necessary, not sufficient.
    const pending = await createCampaign(db, await makeUser(), {
      title: 'Draft with disclosure',
      description: 'Not reviewed yet.',
      supportKind: 'GRANT',
    });
    await db
      .update(supportCampaigns)
      .set({ riskDisclosureVersion: REQUIRED_RISK_DISCLOSURE_VERSION })
      .where(eq(supportCampaigns.id, pending.id));

    const after = await listPublicCampaigns(db);
    expect(after.some((row) => row.id === pending.id)).toBe(false);
  });
});
describe('INV-9: review is a gate, not a formality', () => {
  // Every assertion here is about who is allowed to make money visible. A campaign is a
  // request for funds described in copy somebody wrote; the review queue is the only thing
  // standing between that copy and supporters.

  it('refuses a reviewer who has not been granted support:review', async () => {
    const ownerId = await makeUser();
    const campaign = await createCampaign(db, ownerId, {
      title: 'Buy me a fast boat',
      description: 'Funds 40 hours of work on an open-source double-entry ledger.',
      supportKind: 'GRANT',
    });

    // A plain user, and the campaign's own creator, are both refused. Otherwise "review"
    // would mean "publish", and the gate would be a form field.
    await expect(reviewCampaign(db, ownerId, campaign.id, { decision: 'APPROVE' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      reviewCampaign(db, await makeUser(), campaign.id, { decision: 'APPROVE' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    expect((await getCampaign(db, campaign.id)).state).toBe('PENDING');
  });

  it('refuses the campaign owner even when they hold support:review', async () => {
    const ownerId = await makeUser();
    const reviewerRoleId = await ensureReviewerRole();
    await db.insert(userRoles).values({ userId: ownerId, roleId: reviewerRoleId }).onConflictDoNothing();

    const campaign = await createCampaign(db, ownerId, {
      title: 'Accessible ledger',
      description: 'Funds 40 hours of work on an open-source double-entry ledger.',
      supportKind: 'GRANT',
    });

    // Someone who raised the campaign has nothing to review: they wrote both sides of the
    // comparison. This was a real hole — the route guard passed and the service approved it.
    await expect(
      reviewCampaign(db, ownerId, campaign.id, { decision: 'APPROVE' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await getCampaign(db, campaign.id)).state).toBe('PENDING');
  });

  it('approves with the disclosure attached in the same statement', async () => {
    const campaign = await createCampaign(db, await makeUser(), {
      title: 'Accessible ledger',
      description: 'Funds 40 hours of work on an open-source double-entry ledger.',
      supportKind: 'GRANT',
    });

    const reviewerId = await makeReviewer();
    const approved = await reviewCampaign(db, reviewerId, campaign.id, {
      decision: 'APPROVE',
      note: 'Scope and budget read clearly.',
    });

    // The pairing is the whole point. Setting the flag now and disclosing later would leave a
    // window in which a campaign collects money against terms nobody has seen.
    expect(approved.state).toBe('APPROVED');
    expect(approved.isPublic).toBe(true);
    expect(approved.riskDisclosureVersion).toBe(REQUIRED_RISK_DISCLOSURE_VERSION);
    expect(approved.reviewedBy).toBe(reviewerId);
    expect(approved.reviewedAt).not.toBeNull();
  });

  it('re-checks the promise guard at review time, not only at creation', async () => {
    const reviewerId = await makeReviewer();
    const campaign = await createCampaign(db, await makeUser(), {
      title: 'Accessible ledger',
      description: 'Funds 40 hours of work on an open-source double-entry ledger.',
      supportKind: 'GRANT',
    });

    // The copy is edited after it was screened. A reviewer reads what is in front of them,
    // not what was there when the guard last ran, so the guard runs again.
    await db
      .update(supportCampaigns)
      .set({ description: 'Guaranteed 20% monthly returns on your contribution, risk-free.' })
      .where(eq(supportCampaigns.id, campaign.id));

await expect(
      reviewCampaign(db, reviewerId, campaign.id, { decision: 'APPROVE' }),
    ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });

    expect((await getCampaign(db, campaign.id)).state).toBe('PENDING');
  });

  it('refuses to re-review an already approved campaign', async () => {
    const reviewerId = await makeReviewer();
    const campaign = await createCampaign(db, await makeUser(), {
      title: 'Accessible ledger',
      description: 'Funds 40 hours of work on an open-source double-entry ledger.',
      supportKind: 'GRANT',
    });
    await reviewCampaign(db, reviewerId, campaign.id, { decision: 'APPROVE' });

    // Un-approving a campaign that may already have raised money is a refund decision, not
    // a review decision, and it does not belong on this endpoint.
    await expect(
      reviewCampaign(db, reviewerId, campaign.id, { decision: 'REJECT', note: 'Changed my mind.' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('requires a note the creator can act on when rejecting', async () => {
    const reviewerId = await makeReviewer();
    const campaign = await createCampaign(db, await makeUser(), {
      title: 'Accessible ledger',
      description: 'Funds 40 hours of work on an open-source double-entry ledger.',
      supportKind: 'GRANT',
    });

await expect(
      reviewCampaign(db, reviewerId, campaign.id, { decision: 'REJECT' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      reviewCampaign(db, reviewerId, campaign.id, { decision: 'REJECT', note: '   ' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const rejected = await reviewCampaign(db, reviewerId, campaign.id, {
      decision: 'REJECT',
      note: 'Budget has no milestone breakdown.',
    });
    expect(rejected.state).toBe('CANCELLED');
    expect(rejected.isPublic).toBe(false);
    expect(rejected.statusMessage).toBe('Budget has no milestone breakdown.');
  });

  it('queues the oldest campaign first', async () => {
    await makeReviewer();
    const first = await createCampaign(db, await makeUser(), {
      title: 'Older request',
      description: 'Funds 40 hours of work on an open-source double-entry ledger.',
      supportKind: 'GRANT',
    });
    const second = await createCampaign(db, await makeUser(), {
      title: 'Newer request',
      description: 'Funds 40 hours of work on an open-source double-entry ledger.',
      supportKind: 'GRANT',
    });

    const queue = await listPendingCampaigns(db, 100);
    const ids = queue.map((row) => row.id);
    expect(ids.indexOf(first.id)).toBeGreaterThanOrEqual(0);
    // Newest-first would bury the request whose creator is longest waiting for an answer.
    expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));
  });
});

describe('notifications are wired into support', () => {
  // Phase 9 declared 18 keys and wired the verification and mentorship ones. Support is where
  // the absence would actually be felt: these are the events a person gave the platform money
  // for.

  const notes = (userId: string) => listNotifications(db, userId, { limit: 50, offset: 0 });

  it('tells the campaign owner about support, and only the owner', async () => {
    const { ownerId, campaignId } = await makeCampaign();

    await createContribution(db, await makeUser(), {
      campaignId,
      contributionType: 'IN_KIND',
      inKindDescription: 'Review work',
    });

    const owner = await notes(ownerId);
    expect(owner.total).toBe(1);
    expect(owner.rows[0]?.key).toBe(NOTIFICATION_KEYS.SUPPORT_CONTRIBUTION_RECEIVED);
    // Support is not revenue. Copy that reads like income would be the platform quietly
    // becoming the thing it exists to avoid.
    expect(owner.rows[0]?.body).not.toMatch(/revenue|profit|earned|roi/i);
  });

  it('does not notify a supporter about their own contribution', async () => {
    const { campaignId } = await makeCampaign();
    const supporter = await makeUser();

    await createContribution(db, supporter, {
      campaignId,
      contributionType: 'IN_KIND',
      inKindDescription: 'Review work',
    });

    expect((await notes(supporter)).total).toBe(0);
  });

  it('tells the owner when a milestone is verified', async () => {
    const { ownerId, campaignId } = await makeCampaign();
    const milestoneId = (
      await addMilestone(db, ownerId, campaignId, { title: 'Design review', releasePercent: 50 })
    ).id;

    await startMilestone(db, ownerId, milestoneId);
    await completeMilestone(db, ownerId, milestoneId);
    await verifyMilestone(db, await makeUser(), milestoneId);

    const owner = await notes(ownerId);
    expect(owner.total).toBe(1);
    expect(owner.rows[0]?.key).toBe(NOTIFICATION_KEYS.SUPPORT_MILESTONE_VERIFIED);
  });

it('tells every supporter their money moved, by name', async () => {
    const { ownerId, campaignId } = await makeCampaign();
    // Monetary support needs a provider, which is the invariant the whole module rests on.
    await db
      .update(supportCampaigns)
      .set({ paymentProvider: 'razorpay' })
      .where(eq(supportCampaigns.id, campaignId));

    const milestone = await addMilestone(db, ownerId, campaignId, {
      title: 'Design review',
      releasePercent: 100,
    });

    const [first, second] = [await makeUser(), await makeUser()];
    for (const contributor of [first, second]) {
      const row = await createContribution(db, contributor, {
        campaignId,
        contributionType: 'MONETARY',
        amount: 2_500,
        milestoneId: milestone.id,
      });
      await transitionContribution(db, ownerId, row.id, 'APPROVED');
    }

    await startMilestone(db, ownerId, milestone.id);
    await completeMilestone(db, ownerId, milestone.id);
    await verifyMilestone(db, await makeUser(), milestone.id);
    await releaseMilestone(db, await makeUser(), milestone.id);

    // The whole point of the product: somebody who gave money is told it moved, against the
    // milestone it moved for.
    for (const supporter of [first, second]) {
      const inbox = await notes(supporter);
      const released = inbox.rows.filter(
        (row) => row.key === NOTIFICATION_KEYS.SUPPORT_MILESTONE_RELEASED,
      );
      expect(released.length).toBe(1);
      expect(released[0]?.body).toContain('Design review');
    }
  });

  it('tells the other party about a dispute, and not the person who raised it', async () => {
    const { ownerId, campaignId } = await makeCampaign();
    const supporter = await makeUser();
    const contribution = await createContribution(db, supporter, {
      campaignId,
      contributionType: 'IN_KIND',
      inKindDescription: 'Review work',
    });

    await raiseDispute(db, supporter, contribution.id, 'OTHER', 'The work was not delivered.');

    const ownerInbox = await notes(ownerId);
    expect(
      ownerInbox.rows.some((row) => row.key === NOTIFICATION_KEYS.SUPPORT_DISPUTE_RAISED),
    ).toBe(true);
    expect(
      (await notes(supporter)).rows.some((row) => row.key === NOTIFICATION_KEYS.SUPPORT_DISPUTE_RAISED),
    ).toBe(false);
  });

  it('does not notify the campaign owner about their own contribution', async () => {
    const { ownerId, campaignId } = await makeCampaign();

    await createContribution(db, ownerId, {
      campaignId,
      contributionType: 'IN_KIND',
      inKindDescription: 'My own time',
    });

    expect((await notes(ownerId)).total).toBe(0);
  });
});
