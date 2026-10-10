import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { education, experiences } from '@/server/db/schema/profile-content';
import { userSkills } from '@/server/db/schema/skills';
import { register } from '@/server/modules/auth/service';
import { registerSchema } from '@/server/modules/auth/schemas';
import { getStorage, resetStorageForTests } from '@/server/lib/storage';
import {
  applyExtraction,
  deleteDocument,
  discardExtraction,
  extractDocument,
  getDocument,
  getExtraction,
  listDocuments,
  uploadDocument,
} from '@/server/modules/documents/service';
import { parsePlainText } from '@/server/modules/documents/parser';
import { seedReferenceData } from '../../scripts/seed-reference';
import { ensureSchema, getDb } from '../setup/server';

let db: Db;
const PASSWORD = 'orbital-machinery-9271-vector';

beforeAll(async () => {
  await ensureSchema();
  db = await getDb();
  await seedReferenceData(db);
  resetStorageForTests();
  await getStorage().ensureReady();
});

async function makeUser(): Promise<string> {
  const result = await register(
    db,
    registerSchema.parse({
      email: `doc-${randomUUID().slice(0, 8)}@example.com`,
      password: PASSWORD,
      displayName: `Uploader ${randomUUID().slice(0, 4)}`,
      handle: `d${randomUUID().slice(0, 8)}`,
      roles: ['TALENT'],
      acceptTerms: true,
    }),
  );
  return result.userId;
}

const CV_TEXT = [
  'Rivera Ash',
  'rivera@example.com',
  '',
  'EXPERIENCE',
  'Senior Backend Engineer, Northwind Labs - Jan 2020 - Mar 2024',
  'Software Engineer, Halcyon Systems - 2018 - 2020',
  '',
  'EDUCATION',
  'B.Tech in Computer Science, Delhi Institute - 2014 - 2018',
  '',
  'SKILLS',
  'Python, PostgreSQL, Docker, Kubernetes',
].join('\n');

/** A real PDF header followed by nothing this build can read. */
function pdfBytes(): Buffer {
  return Buffer.concat([
    Buffer.from('%PDF-1.7\n'),
    Buffer.from('%âãÏÓ fake body content that is not a real pdf\n'),
    Buffer.from('%%EOF\n'),
  ]);
}

async function uploadText(userId: string, text = CV_TEXT): Promise<string> {
  const row = await uploadDocument(db, userId, {
    bytes: Buffer.from(text, 'utf8'),
    originalFilename: 'cv.txt',
    declaredMimeType: 'text/plain',
    documentKind: 'CV',
  });
  return row.id;
}

describe('uploading a document', () => {
  it('stores the bytes with a checksum and a server-generated key', async () => {
    const userId = await makeUser();
    const bytes = Buffer.from(CV_TEXT, 'utf8');
    const row = await uploadDocument(db, userId, {
      bytes,
      originalFilename: '../../etc/passwd',
      declaredMimeType: 'text/plain',
    });

    expect(row.checksum).toHaveLength(64);
    expect(row.sizeBytes).toBe(bytes.length);
    // The filename is display only. It never becomes part of a path.
    expect(row.storageKey).not.toContain('passwd');
    expect(row.originalFilename).toBe('passwd');

    expect(await getStorage().exists(row.storageKey)).toBe(true);
  });

  it('refuses a file whose bytes do not match the declared type', async () => {
    const userId = await makeUser();

    // Declares a PDF, is not one. The magic bytes are the only thing trusted.
    await expect(
      uploadDocument(db, userId, {
        bytes: Buffer.from('#!/bin/sh\nrm -rf /\n'),
        originalFilename: 'innocent.pdf',
        declaredMimeType: 'application/pdf',
      }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });
  });

  it('refuses a byte-identical re-upload', async () => {
    const userId = await makeUser();
    const id = await uploadText(userId);

    // Two identical rows would leave a reviewer unable to say which is the submission.
    await expect(uploadText(userId)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await listDocuments(db, userId)).toHaveLength(1);
    expect(id).toBeTruthy();
  });

  it('hides a document from everybody but its owner', async () => {
    const [owner, stranger] = [await makeUser(), await makeUser()];
    const id = await uploadText(owner);

    await expect(getDocument(db, stranger, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(deleteDocument(db, stranger, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await getDocument(db, owner, id)).toBeTruthy();
  });

  it('removes the bytes as well as the row', async () => {
    const userId = await makeUser();
    const row = await getDocument(db, userId, await uploadText(userId));

    await deleteDocument(db, userId, row.id);

    // A row pointing at nothing is a broken promise; an orphaned object is invisible garbage.
    expect(await getStorage().exists(row.storageKey)).toBe(false);
    expect(await listDocuments(db, userId)).toHaveLength(0);
  });
});

describe('extraction proposes; it never asserts', () => {
  it('proposes fields from a plain-text CV without writing anything', async () => {
    const userId = await makeUser();
    const documentId = await uploadText(userId);

    const { document } = await extractDocument(db, userId, documentId);
    expect(document.status).toBe('PARSED');

    const extraction = await getExtraction(db, userId, documentId);
    expect(extraction.proposals.length).toBeGreaterThan(0);

    // The fence: parsing writes nothing to the profile.
    expect(await db.select().from(education).where(eq(education.userId, userId))).toHaveLength(0);
    expect(await db.select().from(experiences).where(eq(experiences.userId, userId))).toHaveLength(0);
    expect(await db.select().from(userSkills).where(eq(userSkills.userId, userId))).toHaveLength(0);
  });

  it('keeps the source line with every proposal', async () => {
    const userId = await makeUser();
    const documentId = await uploadText(userId);
    await extractDocument(db, userId, documentId);

    const { proposals } = await getExtraction(db, userId, documentId);
    // A user can only review a proposal if they can see what it was read from.
    for (const proposal of proposals) {
      expect(proposal.evidenceText.length).toBeGreaterThan(0);
      expect(proposal.confidence).toBeGreaterThan(0);
      expect(proposal.confidence).toBeLessThanOrEqual(100);
    }
    expect(proposals.some((p) => p.evidenceText.includes('Northwind Labs'))).toBe(true);
  });

  it('reports a PDF as unread rather than proposing from it', async () => {
    const userId = await makeUser();
    const row = await uploadDocument(db, userId, {
      bytes: pdfBytes(),
      originalFilename: 'certificate.pdf',
      declaredMimeType: 'application/pdf',
      documentKind: 'CERTIFICATE',
    });

    const { document } = await extractDocument(db, userId, row.id);

    // Failing loudly is the honest answer. A fragile PDF extractor that invents education
    // history is far worse than one that admits it cannot read this.
    expect(document.status).toBe('FAILED');
    expect(document.failureReason).toMatch(/not supported/i);

    const extraction = await getExtraction(db, userId, row.id);
    expect(extraction.proposals).toHaveLength(0);
  });

  it('still stores a PDF as evidence a human can examine', async () => {
    const userId = await makeUser();
    const row = await uploadDocument(db, userId, {
      bytes: pdfBytes(),
      originalFilename: 'certificate.pdf',
      declaredMimeType: 'application/pdf',
      documentKind: 'CERTIFICATE',
    });

    // The reason documents exist: unreadable by the parser, perfectly readable by a reviewer.
    expect(row.checksum).toHaveLength(64);
    expect(await getStorage().exists(row.storageKey)).toBe(true);
    expect(await getDocument(db, userId, row.id)).toBeTruthy();
  });

  it('refuses to process the same document twice', async () => {
    const userId = await makeUser();
    const documentId = await uploadText(userId);
    await extractDocument(db, userId, documentId);

    await expect(extractDocument(db, userId, documentId)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('applying proposals cannot manufacture trust', () => {
  // This is the invariant the whole module exists to protect. An uploaded CV is the claimant
  // describing themselves, so it can only ever produce self-reported claims. If applying an
  // extraction could write a verified row, uploading a document would be a way to raise
  // somebody's trust level, and the entire verification layer would be decorative.

  it('writes self-reported rows and nothing else', async () => {
    const userId = await makeUser();
    const documentId = await uploadText(userId);
    await extractDocument(db, userId, documentId);

    const { proposals } = await getExtraction(db, userId, documentId);
    const skillIndices = proposals.map((p, i) => (p.kind === 'skill' ? i : -1)).filter((i) => i >= 0);
    const educationIndices = proposals
      .map((p, i) => (p.kind === 'education' ? i : -1))
      .filter((i) => i >= 0);

    await applyExtraction(db, userId, documentId, {
      accepted: { skill: skillIndices, education: educationIndices },
    });

    const skills = await db.select().from(userSkills).where(eq(userSkills.userId, userId));
    expect(skills.length).toBeGreaterThan(0);
    for (const claim of skills) {
      expect(claim.verificationStatus).toBe('SELF_REPORTED');
      expect(claim.verifiedBy).toBeNull();
      expect(claim.verifiedAt).toBeNull();
    }

    const records = await db.select().from(education).where(eq(education.userId, userId));
    for (const record of records) {
      expect(record.verificationStatus).toBe('SELF_REPORTED');
      // Traced back to the document that proposed it.
      expect(record.documentId).toBe(documentId);
    }
  });

  it('applies only what the user accepted', async () => {
    const userId = await makeUser();
    const documentId = await uploadText(userId);
    await extractDocument(db, userId, documentId);

    const { proposals } = await getExtraction(db, userId, documentId);
    const skillIndices = proposals.map((p, i) => (p.kind === 'skill' ? i : -1)).filter((i) => i >= 0);
    expect(skillIndices.length).toBeGreaterThan(1);

    // Accept one, reject the rest. A parser that proposes six things has to be able to be
    // right about one of them and wrong about the others.
    const result = await applyExtraction(db, userId, documentId, {
      accepted: { skill: [skillIndices[0]!] },
      rejected: { skill: skillIndices.slice(1) },
    });

    expect(result.applied.skills).toHaveLength(1);
    expect(result.rejected).toBe(skillIndices.length - 1);
    expect(await db.select().from(userSkills).where(eq(userSkills.userId, userId))).toHaveLength(1);
  });

  it('ignores an index that does not point at a proposal of that kind', async () => {
    const userId = await makeUser();
    const documentId = await uploadText(userId);
    await extractDocument(db, userId, documentId);

    const { proposals } = await getExtraction(db, userId, documentId);
    const educationIndex = proposals.findIndex((p) => p.kind === 'education');
    const skillIndex = proposals.findIndex((p) => p.kind === 'skill');
    expect(educationIndex).toBeGreaterThanOrEqual(0);

    // An education index passed as a skill must not write a skill. Accepting "field 3" and
    // getting whatever happens to live at field 3 is how the wrong thing lands on a profile.
    const result = await applyExtraction(db, userId, documentId, {
      accepted: { skill: [educationIndex, skillIndex] },
    });

    expect(result.applied.skills).toHaveLength(1);
    expect(result.applied.education).toBe(0);
    expect(await db.select().from(education).where(eq(education.userId, userId))).toHaveLength(0);
  });

  it('refuses to apply the same extraction twice', async () => {
    const userId = await makeUser();
    const documentId = await uploadText(userId);
    await extractDocument(db, userId, documentId);
    const { proposals } = await getExtraction(db, userId, documentId);
    const skillIndex = proposals.findIndex((p) => p.kind === 'skill');

    await applyExtraction(db, userId, documentId, { accepted: { skill: [skillIndex] } });
    await expect(
      applyExtraction(db, userId, documentId, { accepted: { skill: [skillIndex] } }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('refuses to apply an extraction somebody else owns', async () => {
    const [owner, stranger] = [await makeUser(), await makeUser()];
    const documentId = await uploadText(owner);
    await extractDocument(db, owner, documentId);

    await expect(
      applyExtraction(db, stranger, documentId, { accepted: { skill: [0] } }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('lets proposals be discarded', async () => {
    const userId = await makeUser();
    const documentId = await uploadText(userId);
    await extractDocument(db, userId, documentId);

    await discardExtraction(db, userId, documentId);

    const extraction = await getExtraction(db, userId, documentId);
    expect(extraction.status).toBe('DISCARDED');
    await expect(
      applyExtraction(db, userId, documentId, { accepted: { skill: [0] } }),
    ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
  });
});

describe('the parser stays honest', () => {
  it('does not match a skill inside another word', () => {
    const result = parsePlainText("Interested in Google's cloud and Rust tooling.", ['r', 'go']);
    // "go" must not be found inside "Google".
    expect(result.entities.some((e) => e.value.slug === 'go')).toBe(false);
  });

  it('proposes nothing from text with no recognisable structure', () => {
    const result = parsePlainText('Dear hiring team,\n\nI would like to apply.\n\nThanks.', [
      'python',
      'docker',
    ]);
    expect(result.entities).toHaveLength(0);
  });

  it('leaves the institution unknown rather than guessing one', () => {
    // The parser cannot tell which line names a school, so it does not claim to.
    const result = parsePlainText('B.Tech in Computer Science - 2014 - 2018', []);
    const educationProposal = result.entities.find((e) => e.kind === 'education');
    expect(educationProposal?.value.institution).toBeNull();
    expect(educationProposal?.value.degree).toBe('B.Tech in Computer Science - 2014 - 2018');
  });

  it('marks an open-ended role as current rather than guessing an end date', () => {
    const result = parsePlainText('Engineer, Somewhere - 2022 - present', []);
    const experienceProposal = result.entities.find((e) => e.kind === 'experience');
    expect(experienceProposal?.value.isOngoing).toBe(true);
    expect(experienceProposal?.value.endDate).toBeNull();
  });
});