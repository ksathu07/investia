import { z } from 'zod';
import { evidenceSourceTypeEnum, evidenceSubjectTypeEnum, verificationMethodEnum } from '@/server/db/schema/enums';

/**
 * Verification module contracts.
 *
 * The write schemas deliberately contain **no** `verificationStatus` field. Trust is
 * derived from the append-only ledger by the server; accepting a status from a
 * client would defeat the entire trust layer.
 */

export const subjectTypeSchema = z.enum(evidenceSubjectTypeEnum.enumValues);
export type SubjectType = z.infer<typeof subjectTypeSchema>;

export const sourceTypeSchema = z.enum(evidenceSourceTypeEnum.enumValues);
export const methodSchema = z.enum(verificationMethodEnum.enumValues);
export const decisionSchema = z.enum(['APPROVED', 'REJECTED', 'NEEDS_INFO']);

const subjectStatusSchema = z.enum([
  'UNVERIFIED',
  'SELF_REPORTED',
  'DOCUMENT_VERIFIED',
  'SOURCE_VERIFIED',
  'MENTOR_VERIFIED',
  'ORGANIZATION_VERIFIED',
  'REJECTED',
]);

/** Only http(s) artefacts, for the same reason as every other URL in the system. */
const evidenceUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be a valid http(s) URL');

/**
 * Attach evidence to a claim.
 *
 * `strength` is a machine-observed value only (e.g. "this repository has 40 stars").
 * A user cannot self-assign it through this schema because it is derived from
 * integrations — a self-declared strength would be exactly the kind of invented
 * signal this platform exists to eliminate.
 */
/**
 * Shared shape, kept refinement-free so variants can be derived from it.
 *
 * Zod 4 refuses to `.extend()` or `.omit()` a schema that carries a refinement, so the
 * `expiresAt > capturedAt` rule lives in a helper applied *after* the shape is built.
 */
const createEvidenceShape = z.object({
  subjectType: subjectTypeSchema,
  subjectId: z.string().uuid('Invalid subject reference'),
  title: z.string().trim().min(2).max(200),
  detail: z.string().trim().max(4000).nullish(),
  excerpt: z.string().trim().max(4000).nullish(),
  sourceType: sourceTypeSchema.default('USER_INPUT'),
  sourceRef: z.string().trim().max(500).nullish(),
  artifactUrl: evidenceUrlSchema.nullish(),
  documentId: z.string().uuid().nullish(),
  metricKey: z.string().trim().max(64).nullish(),
  metricValue: z.string().trim().max(64).nullish(),
  capturedAt: z.string().datetime({ offset: true }).optional(),
  expiresAt: z.string().datetime({ offset: true }).nullish(),
});

/** Evidence is only meaningful over a valid window: it cannot expire before it existed. */
function hasValidWindow(value: {
  capturedAt?: string | undefined;
  expiresAt?: string | null | undefined;
}): boolean {
  return (
    !value.capturedAt ||
    !value.expiresAt ||
    new Date(value.expiresAt) > new Date(value.capturedAt)
  );
}

const VALIDITY_WINDOW = {
  path: ['expiresAt'],
  message: 'expiresAt must be after capturedAt',
};

function withValidityWindow<T extends z.ZodType>(schema: T) {
  return schema.refine(
    (value) => hasValidWindow(value as { capturedAt?: string; expiresAt?: string | null }),
    VALIDITY_WINDOW,
  );
}

export const createEvidenceSchema = withValidityWindow(createEvidenceShape.strict());

export type CreateEvidenceInput = z.infer<typeof createEvidenceSchema>;

/**
 * Evidence attached to a project, where the subject comes from the path.
 *
 * `subjectType` and `subjectId` are **removed** rather than overwritten: the project
 * id in the URL is authoritative, and accepting the same fact from the body invites a
 * request that labels evidence for one project while attaching it to another. Being
 * absent rather than ignored means a mismatched body is a `422` the client can see.
 */
export const createProjectEvidenceSchema = withValidityWindow(
  createEvidenceShape.omit({ subjectType: true, subjectId: true }).strict(),
);

export type CreateProjectEvidenceInput = z.infer<typeof createProjectEvidenceSchema>;

/**
 * Request verification of a claim.
 *
 * `requestedMethod` is what the *claimant* asks for; the reviewer may still decide
 * with a different method, and the service checks that the method can grant the
 * resulting status.
 */
export const submitVerificationSchema = z
  .object({
    subjectType: subjectTypeSchema,
    subjectId: z.string().uuid('Invalid subject reference'),
    evidenceId: z.string().uuid().nullish(),
    documentId: z.string().uuid().nullish(),
    requestedMethod: methodSchema.default('DOCUMENT'),
    note: z.string().trim().max(2000).nullish(),
  })
  .strict();

export type SubmitVerificationInput = z.infer<typeof submitVerificationSchema>;

/**
 * A reviewer's decision.
 *
 * `resultingStatus` is required for an approval and forbidden for a rejection, so a
 * rejection cannot accidentally record a trust level.
 */
export const decideVerificationSchema = z
  .object({
    decision: decisionSchema,
    method: methodSchema,
    resultingStatus: subjectStatusSchema.optional(),
    notes: z.string().trim().max(4000).nullish(),
    reference: z.string().trim().max(1000).nullish(),
    /** How long the verification stays valid. Certificates expire. */
    validUntil: z.string().datetime({ offset: true }).nullish(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.decision === 'APPROVED' && !value.resultingStatus) {
      ctx.addIssue({
        code: 'custom',
        path: ['resultingStatus'],
        message: 'An approval must state the resulting trust level',
      });
    }
    if (value.decision === 'REJECTED' && value.resultingStatus) {
      ctx.addIssue({
        code: 'custom',
        path: ['resultingStatus'],
        message: 'A rejection cannot record a trust level',
      });
    }
  });

export type DecideVerificationInput = z.infer<typeof decideVerificationSchema>;

export const revokeVerificationSchema = z
  .object({
    reason: z.string().trim().min(3, 'A reason is required to revoke a verification').max(2000),
  })
  .strict();

export const listSubmissionsQuerySchema = z.object({
  /** `mine` (default) or `queue` for reviewers. */
  scope: z.enum(['mine', 'queue']).default('mine'),
  status: z.enum(['PENDING', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_INFO', 'WITHDRAWN']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListSubmissionsQuery = z.infer<typeof listSubmissionsQuerySchema>;

export const listEvidenceQuerySchema = z.object({
  subjectType: subjectTypeSchema.optional(),
  subjectId: z.string().uuid().optional(),
  /** Only evidence some third party has checked. */
  verifiedOnly: z.enum(['true', 'false']).default('false'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListEvidenceQuery = z.infer<typeof listEvidenceQuerySchema>;



export const verificationIdParamSchema = z.object({
  id: z.string().uuid('Invalid verification id'),
});

export const recordIdParamSchema = z.object({
  recordId: z.string().uuid('Invalid verification record id'),
});

/** Read model for a claim's trust, with the reasoning attached. */
export const claimTrustViewSchema = z.object({
  subjectType: subjectTypeSchema,
  subjectId: z.string().uuid(),
  status: z.string(),
  level: z.string(),
  rationale: z.string(),
  lastApprovedAt: z.string().nullable(),
  lastRejectedAt: z.string().nullable(),
  evidenceCount: z.number().int(),
  verifiedEvidenceCount: z.number().int(),
  records: z.array(
    z.object({
      id: z.string().uuid(),
      method: z.string(),
      decision: z.string(),
      resultingStatus: z.string(),
      reviewerId: z.string().nullable(),
      notes: z.string().nullable(),
      decidedAt: z.string(),
      expiresAt: z.string().nullable(),
      revokedAt: z.string().nullable(),
    }),
  ),
});
export type ClaimTrustView = z.infer<typeof claimTrustViewSchema>;