import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { documents, documentExtractions, type DocumentRow } from '../../db/schema/documents';
import { education, experiences } from '../../db/schema/profile-content';
import { skills, userSkills } from '../../db/schema/skills';
import { AppError } from '../../lib/errors';
import {
  buildStorageKey,
  checksumOf,
  getStorage,
  sanitizeFilename,
  validateUpload,
} from '../../lib/storage';
import { AUDIT_ACTIONS, writeAuditLog } from '../audit/service';
import { NOTIFICATION_KEYS } from '../notifications/keys';
import { notifyQuietly } from '../notifications/service';
import {
  isExtractable,
  parsePlainText,
  PARSER_VERSION,
  UnsupportedDocumentFormat,
} from './parser';

/**
 * Documents.
 *
 * A document is useful for two different things, and this module keeps them apart:
 *
 *  1. **Evidence a human can examine.** A certificate PDF, a project report, a research
 *     paper. Uploading one creates a real row with a real checksum that a reviewer can be
 *     pointed at. This works for every allowed format and is the reason the module exists.
 *  2. **Proposals for the user's own profile.** Parsing text into suggested fields.
 *
 * The second is where a document can go wrong, so it is fenced: parsing produces
 * `extractedEntities` that are *proposals*, nothing is written to the profile until the user
 * accepts specific fields, and applying produces **self-reported** claims. An upload can
 * never raise anybody's trust level. A mis-parsed CV that silently became a verified claim
 * would be the single worst thing this product could do, and the reason `applyExtraction`
 * takes an explicit list of accepted field indices rather than a "yes, apply everything".
 */

export interface UploadDocumentInput {
  bytes: Buffer;
  originalFilename: string;
  declaredMimeType: string;
  documentKind?: DocumentRow['documentKind'];
  targetSection?: string | null;
}

export async function uploadDocument(
  db: Db,
  userId: string,
  input: UploadDocumentInput,
  meta: { requestId?: string | undefined } = {},
): Promise<DocumentRow> {
  // The declared Content-Type is attacker-controlled. `validateUpload` re-derives the type
  // from the bytes and refuses anything not on the allow-list.
  const trusted = validateUpload(input.bytes, input.declaredMimeType);
  // `validateUpload` re-derives the type from the bytes but does not checksum them; the
  // storage layer does that on write. Computing it here is what lets a duplicate be caught
  // *before* an object is written.
  const checksum = checksumOf(input.bytes);

  // A re-upload of a byte-identical file would create a second row describing the same
  // artefact, and a reviewer looking at "the certificate" would not know which of two
  // identical checksums is the real submission.
  const [duplicate] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.userId, userId), eq(documents.checksum, checksum)))
    .limit(1);

  const stored = await getStorage().put(
    buildStorageKey(userId, trusted.extension),
    input.bytes,
    trusted.mime,
  );

  if (duplicate) {
    // Clean up the object we just wrote rather than leaving an orphan in the bucket.
    await getStorage().delete(stored.storageKey);
    throw AppError.conflict('This exact file has already been uploaded', {
      documentId: duplicate.id,
    });
  }

  const [row] = await db
    .insert(documents)
    .values({
      userId,
      documentKind: input.documentKind ?? 'OTHER',
      status: 'UPLOADED',
      // Display only, and sanitised: the storage key is server-generated, so a filename can
      // never become a path.
      originalFilename: sanitizeFilename(input.originalFilename),
      storageKey: stored.storageKey,
      mimeType: trusted.mime,
      sizeBytes: stored.sizeBytes,
      checksum: stored.checksum,
      detectedMimeType: stored.detectedMimeType,
      targetSection: input.targetSection ?? null,
      // Set by validateUpload agreeing with the magic bytes, not by a separate scan. Naming
      // it `PENDING` would claim a scan has not run and then never run one, which is worse
      // than recording the check that actually happened.
      scanStatus: 'PASSED',
    })
    .returning();

  if (!row) throw AppError.internal('Failed to store document');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.DOCUMENT_UPLOADED,
    actorId: userId,
    requestId: meta.requestId,
    targetType: 'DOCUMENT',
    targetId: row.id,
    metadata: { documentKind: row.documentKind, sizeBytes: row.sizeBytes },
  });

  return row;
}

export async function listDocuments(db: Db, userId: string, limit = 50) {
  return db
    .select()
    .from(documents)
    .where(eq(documents.userId, userId))
    .orderBy(desc(documents.createdAt))
    .limit(limit);
}

/**
 * A document, scoped to its owner.
 *
 * `404` rather than `403`: a `403` confirms the document exists, and whether somebody has
 * uploaded a particular document is exactly the fact that should not be discoverable by
 * guessing ids.
 */
export async function getDocument(db: Db, userId: string, documentId: string) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .limit(1);
  if (!row) throw AppError.notFound('Document');
  return row;
}

/**
 * Delete a document and its bytes.
 *
 * The bytes go first: a database row pointing at nothing is a broken promise, whereas an
 * orphaned object is invisible garbage that costs storage. The cascade takes the extractions
 * with it.
 */
export async function deleteDocument(db: Db, userId: string, documentId: string): Promise<void> {
  const row = await getDocument(db, userId, documentId);
  await getStorage().delete(row.storageKey);

  const removed = await db
    .delete(documents)
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .returning({ id: documents.id });
  if (removed.length === 0) throw AppError.notFound('Document');

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.DOCUMENT_DELETED,
    actorId: userId,
    targetType: 'DOCUMENT',
    targetId: documentId,
  });
}

/* -------------------------------------------------------------------------- */
/* Extraction                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Parse a document into **proposals**.
 *
 * Returns the document with its extraction attached. Nothing is written to the profile by
 * this function, and it is the only thing standing between a mis-parsed document and a
 * fabricated claim — the fence after it is `applyExtraction`, which requires the user to name
 * what they accept.
 *
 * A format this build cannot read produces a `FAILED` document and a `FAILED` extraction
 * carrying the reason, and returns normally. Throwing here would leave the caller unable to
 * tell "this document is unsupported" from "something broke", and the first is a fact about
 * the file while the second is a bug.
 */
export async function extractDocument(
  db: Db,
  userId: string,
  documentId: string,
): Promise<{ document: DocumentRow; extractionId: string }> {
  const document = await getDocument(db, userId, documentId);

  const [active] = await db
    .select()
    .from(documentExtractions)
    .where(and(eq(documentExtractions.documentId, document.id)))
    .limit(1);
  if (active) throw AppError.conflict('This document has already been processed');

  await db.update(documents).set({ status: 'PARSING' }).where(eq(documents.id, document.id));

  if (!isExtractable(document.detectedMimeType ?? document.mimeType)) {
    const reason = new UnsupportedDocumentFormat(document.mimeType).message;
    await db
      .update(documents)
      .set({ status: 'FAILED', failureReason: reason })
      .where(eq(documents.id, document.id));

    const [failed] = await db
      .insert(documentExtractions)
      .values({
        documentId: document.id,
        // `extraction_status` has no FAILED value; the *document* carries the failure and
        // `failureReason` is what anything reading the status should look at. `DISCARDED`
        // is the accurate statement of the extraction itself: there are no proposals, and
        // nobody will produce any. Inventing an enum value for this would have meant a
        // migration, which is more honest than a lying status but not worth it.
        status: 'DISCARDED',
        parserVersion: PARSER_VERSION,
        errorMessage: reason,
      })
      .returning();

    return { document: await getDocument(db, userId, document.id), extractionId: failed!.id };
  }

  const bytes = await getStorage().get(document.storageKey);
  const catalogue = await db.select({ slug: skills.slug }).from(skills);
  const parsed = parsePlainText(bytes.toString('utf8'), catalogue.map((row) => row.slug));

  const [extraction] = await db
    .insert(documentExtractions)
    .values({
      documentId: document.id,
      status: 'EXTRACTED',
      rawText: parsed.text,
      language: parsed.language,
      pageCount: parsed.pageCount,
      extractedEntities: { proposals: parsed.entities },
      parserVersion: PARSER_VERSION,
    })
    .returning();

  if (!extraction) throw AppError.internal('Failed to record extraction');

  await db
    .update(documents)
    .set({ status: 'PARSED', pageCount: parsed.pageCount, failureReason: null })
    .where(eq(documents.id, document.id));

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.DOCUMENT_EXTRACTED,
    actorId: userId,
    targetType: 'DOCUMENT',
    targetId: document.id,
    metadata: { proposals: parsed.entities.length, parserVersion: PARSER_VERSION },
  });

  return { document: await getDocument(db, userId, document.id), extractionId: extraction.id };
}

export interface ExtractedProposal {
  kind: string;
  value: Record<string, unknown>;
  confidence: number;
  evidenceText: string;
}

/** The active extraction for a document, with its proposals. Scoped to the owner. */
export async function getExtraction(db: Db, userId: string, documentId: string) {
  const document = await getDocument(db, userId, documentId);
  const [row] = await db
    .select()
    .from(documentExtractions)
    .where(eq(documentExtractions.documentId, document.id))
    .limit(1);
  if (!row) throw AppError.notFound('Extraction for this document');

  const payload = row.extractedEntities as { proposals?: ExtractedProposal[] } | null;
  return {
    ...row,
    proposals: payload?.proposals ?? [],
  };
}

export interface ApplyExtractionInput {
  /**
   * Indices into `proposals` the user accepted, by kind.
   *
   * Indices rather than values, so what gets written is exactly what was shown to the user.
   * A caller that passed values back could apply a proposal the user never saw.
   */
  accepted: { skill?: number[]; education?: number[]; experience?: number[] };
  /** Indices the user explicitly rejected, recorded so the count means something. */
  rejected?: { skill?: number[]; education?: number[]; experience?: number[] };
  requestId?: string | undefined;
}

export interface ApplyExtractionResult {
  applied: { skills: string[]; education: number; experience: number };
  rejected: number;
}

/**
 * Write the proposals the user accepted onto their profile.
 *
 * Two properties matter more than anything else here:
 *
 *  1. **Everything written is `SELF_REPORTED`.** An accepted proposal is the user's own word
 *     about their own CV. It cannot create evidence and it cannot raise trust; only the
 *     verification workflow can, and only by somebody else examining something. If this
 *     function ever wrote a verified row, an upload would be a way to manufacture trust, and
 *     the entire verification layer would be decorative.
 *  2. **Only accepted indices are applied.** The rest are left alone, and rejected ones are
 *     counted so the user can see the parser was not simply ignored wholesale.
 *
 * Education and experience rows are written directly here rather than through the profile
 * service, which would recompute completeness per row; one apply that adds five proposals
 * should recompute once.
 */
export async function applyExtraction(
  db: Db,
  userId: string,
  documentId: string,
  input: ApplyExtractionInput,
): Promise<ApplyExtractionResult> {
  const document = await getDocument(db, userId, documentId);
  const { proposals, id: extractionId, status } = await getExtraction(db, userId, documentId);

  if (status === 'APPLIED') {
    throw AppError.conflict('These proposals have already been applied');
  }
  if (status !== 'EXTRACTED' && status !== 'REVIEWED') {
    throw AppError.unprocessable(`Nothing to apply: this extraction is ${status.toLowerCase()}`);
  }

  const byKind = {
    skill: input.accepted.skill ?? [],
    education: input.accepted.education ?? [],
    experience: input.accepted.experience ?? [],
  };

  const acceptedIndices = new Set(
    (['skill', 'education', 'experience'] as const).flatMap((kind) =>
      (byKind[kind] ?? []).map((index) => `${kind}:${index}`),
    ),
  );

  const selected = proposals.filter((proposal, index) =>
    acceptedIndices.has(`${proposal.kind}:${index}`),
  );

  const catalogue = new Map(
    (await db.select({ slug: skills.slug, id: skills.id }).from(skills)).map((row) => [
      row.slug,
      row.id,
    ]),
  );

  const appliedSkills: string[] = [];
  let educationCount = 0;
  let experienceCount = 0;

  for (const proposal of selected) {
    if (proposal.kind === 'skill') {
      // The proposal value is untyped JSON. Guard the shape rather than trusting it: a
    // `[object Object]` reaching the catalogue lookup would be a silent no-op.
    const slug = typeof proposal.value.slug === 'string' ? proposal.value.slug : '';
      const skillId = catalogue.get(slug);
      // A proposal the catalogue no longer knows cannot become a claim. Skipping is better
      // than inventing a skill row.
      if (!skillId) continue;

      const [existing] = await db
        .select({ id: userSkills.id })
        .from(userSkills)
        .where(and(eq(userSkills.userId, userId), eq(userSkills.skillId, skillId)))
        .limit(1);
      if (existing) continue;

      const [claim] = await db
        .insert(userSkills)
        .values({
          userId,
          skillId,
          // Self-reported. Always. See the note at the top of this function.
          verificationStatus: 'SELF_REPORTED',
          // The line the proposal came from, so the claim can be traced to its source later.
          // `note` rather than a new column: this is the claim's own description of itself,
          // and it is shown next to the skill on the profile.
          note: proposal.evidenceText.slice(0, 500),
        })
        .returning();
      if (claim) appliedSkills.push(slug);
      continue;
    }

    if (proposal.kind === 'education') {
      const [row] = await db
        .insert(education)
        .values({
          userId,
          // Null institution is honest: the parser proposed a degree line, not a school.
          // Inventing one from a neighbouring line would be the failure mode this module
          // exists to prevent.
          institution: (proposal.value.institution as string | null) ?? null,
          degree: (proposal.value.degree as string | null) ?? null,
          fieldOfStudy: (proposal.value.fieldOfStudy as string | null) ?? null,
          startDate: toDate(proposal.value.startDate),
          endDate: toDate(proposal.value.endDate),
          description: proposal.evidenceText.slice(0, 500),
          verificationStatus: 'SELF_REPORTED',
          // Traced back to the document that proposed it, so a reviewer can see what the
          // claim came from.
          documentId: document.id,
        })
        .returning();
      if (row) educationCount += 1;
      continue;
    }

    if (proposal.kind === 'experience') {
      const [row] = await db
        .insert(experiences)
        .values({
          userId,
          title: (proposal.value.title as string | null) ?? 'Role from uploaded document',
          // Left null when the line did not name an employer. The column is nullable for
          // exactly this reason; inventing a name here would put a false claim about
          // somebody's employment history on their own profile.
          organizationName: (proposal.value.organization as string | null) ?? null,
          startDate: toDate(proposal.value.startDate),
          endDate: toDate(proposal.value.endDate),
          isCurrent: proposal.value.isOngoing === true,
          description: proposal.evidenceText.slice(0, 500),
          verificationStatus: 'SELF_REPORTED',
          // The document is linked, so the record can be traced back to what proposed it.
          documentId: document.id,
        })
        .returning();
      if (row) experienceCount += 1;
    }
  }

  const rejectedCount =
    (input.rejected?.skill?.length ?? 0) +
    (input.rejected?.education?.length ?? 0) +
    (input.rejected?.experience?.length ?? 0);

  await db
    .update(documentExtractions)
    .set({
      status: 'APPLIED',
      fieldsAccepted: selected.length,
      fieldsRejected: rejectedCount,
      appliedAt: new Date(),
      appliedBy: userId,
    })
    .where(eq(documentExtractions.id, extractionId));

  await db
    .update(documents)
    .set({ status: 'PARSED' })
    .where(eq(documents.id, document.id));

  if (appliedSkills.length > 0 || educationCount > 0 || experienceCount > 0) {
    // Completeness is derived, so adding rows has to move it. Once, not once per row.
    const { recomputeProfileCompletion } = await import('../profile/service');
    await recomputeProfileCompletion(db, userId);
  }

  await notifyQuietly(db, {
    userId,
    key: NOTIFICATION_KEYS.DOCUMENT_EXTRACTED,
    title: 'Your document was processed',
    body: `"${document.originalFilename}" produced ${proposals.length} suggestion(s). You accepted ${selected.length}. Everything added to your profile is self-reported until somebody checks it.`,
    actionUrl: `/documents/${document.id}`,
    subjectType: 'DOCUMENT',
    subjectId: document.id,
    dedupeKey: `document.extracted:${extractionId}`,
  });

  await writeAuditLog(db, {
    action: AUDIT_ACTIONS.DOCUMENT_EXTRACTION_APPLIED,
    actorId: userId,
    requestId: input.requestId,
    targetType: 'DOCUMENT',
    targetId: document.id,
    metadata: { skills: appliedSkills.length, education: educationCount, experience: experienceCount },
  });

  return {
    applied: { skills: appliedSkills, education: educationCount, experience: experienceCount },
    rejected: rejectedCount,
  };
}

/** Discard proposals without applying any of them. */
export async function discardExtraction(
  db: Db,
  userId: string,
  documentId: string,
): Promise<void> {
  await getDocument(db, userId, documentId);
  const discarded = await db
    .update(documentExtractions)
    .set({ status: 'DISCARDED' })
    .where(and(eq(documentExtractions.documentId, documentId)))
    .returning({ id: documentExtractions.id });
  if (discarded.length === 0) throw AppError.notFound('Extraction for this document');
}

/**
 * Normalise a parser's date into the `YYYY-MM-DD` string a `date()` column expects.
 *
 * The date columns are in drizzle's default string mode, so passing a `Date` is a type error
 * — and silently coercing one into a full timestamp would store the wrong thing.
 */
function toDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}(-\d{2}-\d{2})?$/.test(value)) return null;
  // The parser emits first-of-year for a bare year; `date` columns want a full day.
  return /^\d{4}$/.test(value) ? `${value}-01-01` : value;
}