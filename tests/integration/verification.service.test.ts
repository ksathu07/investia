import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/server/db/client';
import { education, experiences } from '@/server/db/schema/profile-content';
import { projectMembers, projects } from '@/server/db/schema/projects';
import { userSkills } from '@/server/db/schema/skills';
import { evidence, verificationSubmissions } from '@/server/db/schema/trust';
import { users } from '@/server/db/schema/identity';
import { AppError } from '@/server/lib/errors';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { grantRole } from '../../scripts/seed-reference';
import { createProjectSchema } from '@/server/modules/projects/schemas';
import { createProject } from '@/server/modules/projects/service';
import { createUserSkillSchema } from '@/server/modules/skills/schemas';
import { addUserSkill } from '@/server/modules/skills/service';
import {
  canWriteEvidenceFor,
  createEvidence,
  decideVerification,
  getClaimTrust,
  refreshClaimTrust,
  resolveSubjectOwner,
  revokeVerificationRecord,
  submitVerification,
  withdrawSubmission,
} from '@/server/modules/verification/service';
import {
  createEvidenceSchema,
  decideVerificationSchema,
  submitVerificationSchema,
} from '@/server/modules/verification/schemas';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

/**
 * Evidence + verification integration tests.
 *
 * The security properties under test:
 *  - polymorphic evidence cannot be attached to a claim the author does not own,
 *  - trust is derived from the ledger, never assigned,
 *  - a reviewer cannot review themselves,
 *  - a weak method cannot manufacture a strong level,
 *  - revocation lowers trust automatically.
 */

let db: Db;
const STRONG_PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
  await seedReferenceData(db);
});

async function createUser(roles: ('TALENT' | 'MENTOR' | 'ORGANIZATION' | 'INVESTOR')[] = ['TALENT']) {
  const input = registerSchema.parse({
    email: `ver-${randomUUID().slice(0, 8)}@example.com`,
    password: STRONG_PASSWORD,
    displayName: 'Verification Tester',
    handle: `v${randomUUID().slice(0, 8)}`,
    roles: [roles[0] ?? 'TALENT'],
    acceptTerms: true,
  });
  const result = await register(db, input);
  return { userId: result.userId, ...input };
}

/** A mentor is used as the reviewer for mentor-grade verification. */
async function createReviewer(role: 'MENTOR' | 'ORGANIZATION') {
  const user = await createUser([role]);
  await grantRole(db, user.userId, role);
  return user;
}

async function createSkillClaim(userId: string, slug = 'python') {
  const claim = await addUserSkill(db, userId, createUserSkillSchema.parse({ skillSlug: slug, level: 4 }));
  return claim;
}

const self = (userId: string) => ({ userId, isAdmin: false });
const admin = (userId: string) => ({ userId, isAdmin: true });
/** An admin reviewing: may use any method, but still cannot review themselves. */
const adminReviewerActor = (userId: string) => ({
  userId,
  isAdmin: true,
  canReview: true,
  roles: ['ADMIN'] as const,
});
/** A reviewer holds verification:review without being an administrator. */
const reviewerActor = (userId: string) => ({ userId, isAdmin: false, canReview: true });
/** A mentor reviewing: can attest with MENTOR, never with ORGANIZATION. */
const mentorActor = (userId: string) => ({
  userId,
  isAdmin: false,
  canReview: true,
  roles: ['MENTOR'] as const,
});
/** An organization member reviewing: may attest for an organization. */
const organizationActor = (userId: string) => ({
  userId,
  isAdmin: false,
  canReview: true,
  roles: ['ORGANIZATION'] as const,
});

describe('subject resolution', () => {
  it('resolves the owner of each supported claim type', async () => {
    const user = await createUser();

    const educationRow = await db
      .insert(education)
      .values({ userId: user.userId, institution: 'Northfield University' })
      .returning({ id: education.id });
    const experienceRow = await db
      .insert(experiences)
      .values({ userId: user.userId, organizationName: 'Acme', title: 'Engineer' })
      .returning({ id: experiences.id });
    const skillClaim = await createSkillClaim(user.userId);

    for (const [subjectType, subjectId] of [
      ['EDUCATION', educationRow[0]?.id],
      ['EXPERIENCE', experienceRow[0]?.id],
      ['USER_SKILL', skillClaim.id],
    ] as const) {
      if (!subjectId) throw new Error('fixture missing');
      const resolved = await resolveSubjectOwner(db, subjectType, subjectId);
      expect(resolved?.ownerId).toBe(user.userId);
    }
  });

  it('returns null for a claim that does not exist', async () => {
    expect(await resolveSubjectOwner(db, 'USER_SKILL', randomUUID())).toBeNull();
  });
});

describe('evidence ownership', () => {
  it('refuses evidence on a claim the author does not own', async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const claim = await createSkillClaim(owner.userId);

    const input = createEvidenceSchema.parse({
      subjectType: 'USER_SKILL',
      subjectId: claim.id,
      title: 'Repository demonstrating this skill',
    });

    // Not found, not forbidden: a 403 would confirm the claim exists.
    await expect(createEvidence(db, self(stranger.userId), input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('refuses evidence on a claim that does not exist', async () => {
    const user = await createUser();
    const input = createEvidenceSchema.parse({
      subjectType: 'USER_SKILL',
      subjectId: randomUUID(),
      title: 'Evidence for something imaginary',
    });
    await expect(createEvidence(db, self(user.userId), input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('allows the owner to attach evidence to their own claim', async () => {
    const user = await createUser();
    const claim = await createSkillClaim(user.userId);

    const row = await createEvidence(
      db,
      self(user.userId),
      createEvidenceSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: claim.id,
        title: 'GitHub repository',
        artifactUrl: 'https://github.com/example/repo',
        sourceType: 'PROJECT_ARTIFACT',
      }),
    );

    expect(row.verificationStatus).toBe('SELF_REPORTED');
    expect(row.subjectId).toBe(claim.id);
  });

  it('lets a project contributor corroborate but not claim ownership', async () => {
    const owner = await createUser();
    const contributor = await createUser();
    const project = await createProject(
      db,
      owner.userId,
      createProjectSchema.parse({ title: `Evidence project ${randomUUID().slice(0, 6)}` }),
    );
    await db.insert(projectMembers).values({
      projectId: project.id,
      userId: contributor.userId,
      memberRole: 'CONTRIBUTOR',
    });

    expect(await canWriteEvidenceFor(db, 'PROJECT', project.id, self(contributor.userId))).toBe(true);

    // But a stranger cannot.
    const stranger = await createUser();
    expect(await canWriteEvidenceFor(db, 'PROJECT', project.id, self(stranger.userId))).toBe(false);
  });

  it('never accepts a client-supplied verification status', () => {
    // The schema has no such field, so this is a validation error rather than a
    // silently ignored key — which is what stops a client marking its own claim.
    expect(() =>
      createEvidenceSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: randomUUID(),
        title: 'Trying to self-verify',
        verificationStatus: 'ORGANIZATION_VERIFIED',
      }),
    ).toThrow();

    expect(() =>
      createEvidenceSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: randomUUID(),
        title: 'Trying to invent strength',
        strength: 100,
      }),
    ).toThrow();
  });

  it('rejects an evidence expiry before its capture date', () => {
    expect(() =>
      createEvidenceSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: randomUUID(),
        title: 'Backwards dates',
        capturedAt: '2026-06-01T00:00:00.000Z',
        expiresAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toThrow();
  });

  it('rejects a non-http artefact URL', () => {
    expect(() =>
      createEvidenceSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: randomUUID(),
        title: 'javascript scheme',
        artifactUrl: 'javascript:alert(1)',
      }),
    ).toThrow();
  });
});

describe('verification workflow', () => {
  it('approves with document evidence and raises the derived status', async () => {
    const owner = await createUser();
    const reviewer = await createReviewer('MENTOR');
    const claim = await createSkillClaim(owner.userId);

    const row = await createEvidence(
      db,
      self(owner.userId),
      createEvidenceSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: claim.id,
        title: 'Certificate PDF',
        sourceType: 'DOCUMENT',
      }),
    );

    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: claim.id,
        evidenceId: row.id,
        requestedMethod: 'DOCUMENT',
      }),
    );

    expect(submission.status).toBe('PENDING');

    await decideVerification(db, mentorActor(reviewer.userId), submission.id, {
      decision: 'APPROVED',
      method: 'DOCUMENT',
      resultingStatus: 'DOCUMENT_VERIFIED',
      notes: 'Certificate checked against the issuing body',
    });

    const trust = await getClaimTrust(db, 'USER_SKILL', claim.id);
    expect(trust.status).toBe('DOCUMENT_VERIFIED');
    expect(trust.records).toHaveLength(1);

    // The claim's cached column must agree with the derived value.
    const [skillRow] = await db.select().from(userSkills).where(eq(userSkills.id, claim.id));
    expect(skillRow?.verificationStatus).toBe('DOCUMENT_VERIFIED');
  });

  it('never lets a client assign the resulting trust level', () => {
    // An approval without a resulting level is incomplete and must be rejected.
    expect(
      decideVerificationSchema.safeParse({ decision: 'APPROVED', method: 'DOCUMENT' }).success,
    ).toBe(false);
    // A rejection must not record a level.
    expect(
      decideVerificationSchema.safeParse({
        decision: 'REJECTED',
        method: 'DOCUMENT',
        resultingStatus: 'MENTOR_VERIFIED',
      }).success,
    ).toBe(false);
  });

  it('refuses a method that cannot grant the requested level', async () => {
    const owner = await createUser();
    const mentor = await createReviewer('MENTOR');
    const claim = await createSkillClaim(owner.userId);

    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    // A mentor cannot manufacture organization-grade trust.
    await expect(
      decideVerification(db, reviewerActor(mentor.userId), submission.id, {
        decision: 'APPROVED',
        method: 'MENTOR',
        resultingStatus: 'ORGANIZATION_VERIFIED',
      }),
    ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
  });

  it('refuses to let a reviewer decide their own claim', async () => {
    const reviewer = await createReviewer('MENTOR');
    const claim = await createSkillClaim(reviewer.userId);

    const submission = await submitVerification(
      db,
      reviewer.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    await expect(
      decideVerification(db, mentorActor(reviewer.userId), submission.id, {
        decision: 'APPROVED',
        method: 'MENTOR',
        resultingStatus: 'MENTOR_VERIFIED',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('records a rejection and shows it as the derived status', async () => {
    const owner = await createUser();
    const reviewer = await createReviewer('MENTOR');
    const claim = await createSkillClaim(owner.userId);

    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    await decideVerification(db, mentorActor(reviewer.userId), submission.id, {
      decision: 'REJECTED',
      method: 'DOCUMENT',
      notes: 'Uploaded file could not be matched to the issuing body',
    });

    const trust = await getClaimTrust(db, 'USER_SKILL', claim.id);
    expect(trust.status).toBe('REJECTED');
    expect(trust.rationale).toMatch(/rejected/i);

    const [skillRow] = await db.select().from(userSkills).where(eq(userSkills.id, claim.id));
    expect(skillRow?.verificationStatus).toBe('REJECTED');
  });

  it('refuses to let a mentor attest with the organization method', async () => {
    const owner = await createUser();
    const mentor = await createReviewer('MENTOR');

    const claim = await createSkillClaim(owner.userId);
    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    // checkMethodGrants alone would allow this: ORGANIZATION can grant
    // ORGANIZATION_VERIFIED. The missing question was whether a *mentor* gets to
    // speak for an organization, which is the whole point of the trust ladder.
    await expect(
      decideVerification(db, mentorActor(mentor.userId), submission.id, {
        decision: 'APPROVED',
        method: 'ORGANIZATION',
        resultingStatus: 'ORGANIZATION_VERIFIED',
      }),
    ).rejects.toThrow(/cannot attest with organization/i);

    expect((await getClaimTrust(db, 'USER_SKILL', claim.id)).status).not.toBe(
      'ORGANIZATION_VERIFIED',
    );
  });

  it('lets an organization attest with the organization method', async () => {
    const owner = await createUser();
    const orgReviewer = await createReviewer('ORGANIZATION');

    const claim = await createSkillClaim(owner.userId);
    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    await decideVerification(db, organizationActor(orgReviewer.userId), submission.id, {
      decision: 'APPROVED',
      method: 'ORGANIZATION',
      resultingStatus: 'ORGANIZATION_VERIFIED',
    });

    expect((await getClaimTrust(db, 'USER_SKILL', claim.id)).status).toBe(
      'ORGANIZATION_VERIFIED',
    );
  });

  it('never lets an admin review their own claim', async () => {
    // An administrator reviewing themselves is precisely the case where nothing
    // technical prevents it, which is why the check must not be gated on role.
    const adminUser = await createUser();
    await grantRole(db, adminUser.userId, 'ADMIN');

    const claim = await createSkillClaim(adminUser.userId);
    const submission = await submitVerification(
      db,
      adminUser.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    await expect(
      decideVerification(db, adminReviewerActor(adminUser.userId), submission.id, {
        decision: 'APPROVED',
        method: 'ADMIN_REVIEW',
        resultingStatus: 'MENTOR_VERIFIED',
      }),
    ).rejects.toThrow(/cannot review your own/i);
  });

  it('treats NEEDS_INFO as a workflow state, not a rejection', async () => {
    const owner = await createUser();
    const reviewer = await createReviewer('MENTOR');
    const claim = await createSkillClaim(owner.userId);
    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    await decideVerification(db, mentorActor(reviewer.userId), submission.id, {
      decision: 'NEEDS_INFO',
      method: 'DOCUMENT',
      notes: 'Please upload the certificate itself',
    });

    // A request for more information is not a refusal. Reporting it as REJECTED
    // would tell the claimant their claim was denied when a document was merely
    // missing, and would persist that lie in the ledger.
    const trust = await getClaimTrust(db, 'USER_SKILL', claim.id);
    expect(trust.status).not.toBe('REJECTED');
    expect(trust.status).toBe('UNVERIFIED');

    const [row] = await db
      .select()
      .from(verificationSubmissions)
      .where(eq(verificationSubmissions.id, submission.id));
    expect(row?.status).toBe('NEEDS_INFO');
    expect(row?.decidedAt).not.toBeNull();
  });

  it('does not mark unexamined evidence as verified when the ledger is refreshed', async () => {
    // Guards the specific regression: refreshing a claim used to copy the claim's
    // level onto every evidence row it owned, including rows no reviewer had seen.
    const owner = await createUser();
    const reviewer = await createReviewer('MENTOR');
    const claim = await createSkillClaim(owner.userId);

    const checked = await createEvidence(db, self(owner.userId), {
      subjectType: 'USER_SKILL',
      subjectId: claim.id,
      sourceType: 'DOCUMENT',
      title: 'Certificate',
    });
    await createEvidence(db, self(owner.userId), {
      subjectType: 'USER_SKILL',
      subjectId: claim.id,
      sourceType: 'USER_INPUT',
      title: 'Unrelated self-posted link',
    });

    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: claim.id,
        evidenceId: checked.id,
      }),
    );
    await decideVerification(db, mentorActor(reviewer.userId), submission.id, {
      decision: 'APPROVED',
      method: 'MENTOR',
      resultingStatus: 'MENTOR_VERIFIED',
    });

    await refreshClaimTrust(db, 'USER_SKILL', claim.id);

    const rows = await db.select().from(evidence).where(eq(evidence.subjectId, claim.id));
    const untouched = rows.find((r) => r.title === 'Unrelated self-posted link');
    expect(untouched?.verificationStatus).toBe('SELF_REPORTED');
  });

  it('never promotes evidence nobody examined when one document is approved', async () => {
    const owner = await createUser();
    const reviewer = await createReviewer('MENTOR');
    const claim = await createSkillClaim(owner.userId);

    // Three artefacts the claimant attached. A reviewer will check exactly one.
    const checked = await createEvidence(db, self(owner.userId), {
      subjectType: 'USER_SKILL',
      subjectId: claim.id,
      sourceType: 'DOCUMENT',
      title: 'Certificate',
    });
    for (const title of ['Self-posted project', 'Screenshot', 'Blog link']) {
      await createEvidence(db, self(owner.userId), {
        subjectType: 'USER_SKILL',
        subjectId: claim.id,
        sourceType: 'USER_INPUT',
        title,
      });
    }

    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: claim.id,
        evidenceId: checked.id,
      }),
    );
    await decideVerification(db, mentorActor(reviewer.userId), submission.id, {
      decision: 'APPROVED',
      method: 'MENTOR',
      resultingStatus: 'MENTOR_VERIFIED',
    });

    // The claim is mentor-verified, but only the artefact that was examined says so.
    // Marking all four would claim three documents were reviewed when they were not.
    const rows = await db.select().from(evidence).where(eq(evidence.subjectId, claim.id));
    expect(rows.filter((r) => r.verificationStatus === 'MENTOR_VERIFIED')).toHaveLength(1);

    const trust = await getClaimTrust(db, 'USER_SKILL', claim.id);
    expect(trust.level).toBe('MENTOR_VERIFIED');
    expect(trust.evidenceCount).toBe(4);
    expect(trust.verifiedEvidenceCount).toBe(1);
  });

  it('drops the evidence level back when the approval behind it is revoked', async () => {
    const owner = await createUser();
    const reviewer = await createReviewer('MENTOR');
    const adminUser = await createUser();
    await grantRole(db, adminUser.userId, 'ADMIN');

    const claim = await createSkillClaim(owner.userId);
    const artefact = await createEvidence(db, self(owner.userId), {
      subjectType: 'USER_SKILL',
      subjectId: claim.id,
      sourceType: 'DOCUMENT',
      title: 'Certificate',
    });

    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: claim.id,
        evidenceId: artefact.id,
      }),
    );
    const approved = await decideVerification(db, mentorActor(reviewer.userId), submission.id, {
      decision: 'APPROVED',
      method: 'MENTOR',
      resultingStatus: 'MENTOR_VERIFIED',
    });

    await revokeVerificationRecord(db, admin(adminUser.userId), approved.id, 'Forged document');

    const [row] = await db.select().from(evidence).where(eq(evidence.id, artefact.id));
    expect(row?.verificationStatus).toBe('SELF_REPORTED');
    expect((await getClaimTrust(db, 'USER_SKILL', claim.id)).verifiedEvidenceCount).toBe(0);
  });

  it('refuses a second decision on the same submission', async () => {
    const owner = await createUser();
    const reviewer = await createReviewer('MENTOR');
    const claim = await createSkillClaim(owner.userId);

    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    const decision = {
      decision: 'APPROVED' as const,
      method: 'DOCUMENT' as const,
      resultingStatus: 'DOCUMENT_VERIFIED' as const,
    };

    await decideVerification(db, reviewerActor(reviewer.userId), submission.id, decision);
    await expect(decideVerification(db, reviewerActor(reviewer.userId), submission.id, decision)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('refuses a duplicate open submission for the same claim', async () => {
    const owner = await createUser();
    const claim = await createSkillClaim(owner.userId);

    await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    await expect(
      submitVerification(
        db,
        owner.userId,
        submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('lets a claimant withdraw an open request', async () => {
    const owner = await createUser();
    const claim = await createSkillClaim(owner.userId);
    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    await withdrawSubmission(db, self(owner.userId), submission.id);
    const after = await getClaimTrust(db, 'USER_SKILL', claim.id);
    expect(after.records).toHaveLength(0);
  });

  it('hides another user submission', async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const claim = await createSkillClaim(owner.userId);
    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );

    const { getSubmission } = await import('@/server/modules/verification/service');
    await expect(getSubmission(db, self(stranger.userId), submission.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await getSubmission(db, self(owner.userId), submission.id)).toBeDefined();
  });
});

describe('revocation', () => {
  it('lowers trust automatically when an approval is revoked', async () => {
    const owner = await createUser();
    const reviewer = await createReviewer('MENTOR');
    const adminUser = await createUser();
    await grantRole(db, adminUser.userId, 'ADMIN');

    const claim = await createSkillClaim(owner.userId);
    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );
    const approved = await decideVerification(db, mentorActor(reviewer.userId), submission.id, {
      decision: 'APPROVED',
      method: 'MENTOR',
      resultingStatus: 'MENTOR_VERIFIED',
    });

    expect((await getClaimTrust(db, 'USER_SKILL', claim.id)).status).toBe('MENTOR_VERIFIED');

    await revokeVerificationRecord(
      db,
      admin(adminUser.userId),
      approved.id,
      'Mentor later found to lack relevant expertise',
    );

    // The derived level falls back with no other bookkeeping.
    const trust = await getClaimTrust(db, 'USER_SKILL', claim.id);
    expect(trust.level).toBe('UNVERIFIED');
    const [skillRow] = await db.select().from(userSkills).where(eq(userSkills.id, claim.id));
    expect(skillRow?.verificationStatus).not.toBe('MENTOR_VERIFIED');
  });

  it('refuses to revoke twice', async () => {
    const owner = await createUser();
    const reviewer = await createReviewer('MENTOR');
    const adminUser = await createUser();
    await grantRole(db, adminUser.userId, 'ADMIN');

    const claim = await createSkillClaim(owner.userId);
    const submission = await submitVerification(
      db,
      owner.userId,
      submitVerificationSchema.parse({ subjectType: 'USER_SKILL', subjectId: claim.id }),
    );
    const approved = await decideVerification(db, mentorActor(reviewer.userId), submission.id, {
      decision: 'APPROVED',
      method: 'MENTOR',
      resultingStatus: 'MENTOR_VERIFIED',
    });

    await revokeVerificationRecord(db, admin(adminUser.userId), approved.id, 'Reason');

    await expect(
      revokeVerificationRecord(db, admin(adminUser.userId), approved.id, 'Again'),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('evidence revocation', () => {
  it('removes revoked evidence from derived counts', async () => {
    const owner = await createUser();
    const claim = await createSkillClaim(owner.userId);

    const row = await createEvidence(
      db,
      self(owner.userId),
      createEvidenceSchema.parse({
        subjectType: 'USER_SKILL',
        subjectId: claim.id,
        title: 'Repository link',
      }),
    );

    expect((await getClaimTrust(db, 'USER_SKILL', claim.id)).evidenceCount).toBe(1);

    const { revokeEvidence } = await import('@/server/modules/verification/service');
    await revokeEvidence(db, self(owner.userId), row.id, 'Repository was deleted');

    expect((await getClaimTrust(db, 'USER_SKILL', claim.id)).evidenceCount).toBe(0);

    // The row is retained for audit rather than deleted.
    const [retained] = await db.select().from(evidence).where(eq(evidence.id, row.id));
    expect(retained).toBeDefined();
    expect(retained?.revokedAt).not.toBeNull();
  });
});

describe('claim status is derived, never assigned', () => {
  it('recomputes from the ledger when explicitly refreshed', async () => {
    const owner = await createUser();
    const claim = await createSkillClaim(owner.userId);

    // Force the cached column to a lie, then refresh.
    await db
      .update(userSkills)
      .set({ verificationStatus: 'ORGANIZATION_VERIFIED' })
      .where(eq(userSkills.id, claim.id));

    const status = await refreshClaimTrust(db, 'USER_SKILL', claim.id);
    // With no approvals on record, the cache must be corrected down.
    expect(status).toBe('UNVERIFIED');

    const [row] = await db.select().from(userSkills).where(eq(userSkills.id, claim.id));
    expect(row?.verificationStatus).toBe('UNVERIFIED');
  });
});

describe('project evidence', () => {
  it('resolves a project claim and rejects a foreign one', async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const project = await createProject(
      db,
      owner.userId,
      createProjectSchema.parse({ title: `Trust project ${randomUUID().slice(0, 6)}` }),
    );

    const input = createEvidenceSchema.parse({
      subjectType: 'PROJECT',
      subjectId: project.id,
      title: 'Live deployment',
      artifactUrl: 'https://example.com',
    });

    await expect(createEvidence(db, self(stranger.userId), input)).rejects.toBeInstanceOf(AppError);
    await expect(createEvidence(db, self(owner.userId), input)).resolves.toBeDefined();

    expect(await resolveSubjectOwner(db, 'PROJECT', project.id)).toEqual({
      ownerId: owner.userId,
      label: 'project',
    });
  });

  it('leaves an unverified project at its default status', async () => {
    const owner = await createUser();
    const project = await createProject(
      db,
      owner.userId,
      createProjectSchema.parse({ title: `Plain project ${randomUUID().slice(0, 6)}` }),
    );

    const [row] = await db.select().from(projects).where(eq(projects.id, project.id));
    expect(row?.verificationStatus).toBe('SELF_REPORTED');
    expect(await db.select().from(users).limit(1)).toHaveLength(1);
  });
});