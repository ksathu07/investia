import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { documentKindEnum, documentStatusEnum, extractionStatusEnum } from './enums';
import { users } from './identity';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/**
 * Uploaded artefacts. The binary is never stored in the database: `storageKey`
 * points at the object store (or the local, non-executable dev directory) and is
 * generated server-side — the client filename is metadata only.
 */
export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    documentKind: documentKindEnum('document_kind').notNull().default('OTHER'),
    status: documentStatusEnum('status').notNull().default('UPLOADED'),

    /** Sanitised original filename (display only). */
    originalFilename: varchar('original_filename', { length: 255 }).notNull(),
    /** Server-generated path. Random, unguessable, never derived from user input. */
    storageKey: varchar('storage_key', { length: 400 }).notNull(),
    mimeType: varchar('mime_type', { length: 160 }).notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    /** SHA-256 of the bytes: dedupe + tamper evidence + evidence integrity. */
    checksum: varchar('checksum', { length: 64 }).notNull(),
    /** Magic bytes detected server-side, independent of the declared MIME type. */
    detectedMimeType: varchar('detected_mime_type', { length: 160 }),
    pageCount: integer('page_count'),

    /** Which profile section this document is intended to substantiate. */
    targetSection: varchar('target_section', { length: 48 }),
    scanStatus: varchar('scan_status', { length: 24 }).notNull().default('PENDING'),
    failureReason: text('failure_reason'),

    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('documents_user_idx').on(table.userId, table.createdAt),
    index('documents_status_idx').on(table.status),
    uniqueIndex('documents_storage_key_uq').on(table.storageKey),
    check('documents_size_positive', sql`${table.sizeBytes} > 0`),
  ],
);

/**
 * Structured output of the document pipeline.
 *
 * `rawText` is stored encrypted-at-rest by the storage layer (or omitted when
 * `STORAGE_KEEP_TEXT=false`), because resumes contain highly sensitive personal data.
 * `extractedEntities` is a *proposal*: nothing is written to the profile until the
 * user explicitly accepts individual fields (`status = APPLIED`). This is the
 * mechanism that prevents a mis-parsed CV from inventing a claim.
 */
export const documentExtractions = pgTable(
  'document_extractions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    status: extractionStatusEnum('status').notNull().default('PENDING'),
    rawText: text('raw_text'),
    language: varchar('language', { length: 16 }),
    pageCount: integer('page_count'),
    /**
     * `extractedEntities` shape:
     *   { education?: [...], experiences?: [...], skills?: [{ name, evidenceText }],
     *     certifications?: [...], achievements?: [...], links?: [...], contacts?: {...} }
     * Every entry keeps `confidence` and `evidenceText` so the user can judge it.
     */
    extractedEntities: jsonb('extracted_entities').$type<Record<string, unknown>>(),
    /** Number of fields the user accepted / rejected / left untouched. */
    fieldsAccepted: integer('fields_accepted').notNull().default(0),
    fieldsRejected: integer('fields_rejected').notNull().default(0),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    appliedBy: uuid('applied_by').references(() => users.id, { onDelete: 'set null' }),
    parserVersion: varchar('parser_version', { length: 32 }),
    errorMessage: text('error_message'),
    isDemo: boolean('is_demo').notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index('document_extractions_document_idx').on(table.documentId),
    index('document_extractions_status_idx').on(table.status),
    uniqueIndex('document_extractions_active_uq')
      .on(table.documentId)
      .where(sql`${table.status} <> 'DISCARDED'`),
  ],
);

export const documentsRelations = relations(documents, ({ one, many }) => ({
  user: one(users, { fields: [documents.userId], references: [users.id] }),
  extractions: many(documentExtractions),
}));

export const documentExtractionsRelations = relations(documentExtractions, ({ one }) => ({
  document: one(documents, {
    fields: [documentExtractions.documentId],
    references: [documents.id],
  }),
}));

export type DocumentRow = typeof documents.$inferSelect;
export type DocumentExtractionRow = typeof documentExtractions.$inferSelect;