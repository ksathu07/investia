import { defineRoute, handlerFor } from '@/server/http/route';
import { validateQuery } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { buildPageMeta } from '@/server/lib/pagination';
import { getEnv } from '@/server/lib/env';
import { AppError } from '@/server/lib/errors';
import { listDocuments, uploadDocument } from '@/server/modules/documents/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/documents` — the caller's own uploads.
 *
 * `POST` takes **multipart/form-data**, not a JSON body with base64: base64 inflates a
 * 10 MB upload by a third before it is even validated, and the size limit is a limit on
 * bytes.
 *
 * Two rejections happen before anything is stored, both in the service:
 *  - the declared Content-Type is ignored and the type is re-derived from the file's magic
 *    bytes, because a client-supplied type is trivially forged
 *  - a byte-identical re-upload is refused, so "the certificate" cannot be two rows
 *
 * The `storageKey` is never returned. It is server-generated and unguessable, and handing
 * it out would make every document fetchable by anyone who ever saw a URL with it.
 */

const LIST_QUERY = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const FIELDS = z.object({
  documentKind: z
    .enum(['CV', 'RESUME', 'CERTIFICATE', 'PROJECT_DOC', 'RESEARCH_PAPER', 'PORTFOLIO', 'OTHER'])
    .optional(),
  targetSection: z.string().trim().max(48).optional(),
});

/** Strip the server-generated storage key before a document ever leaves the process. */
function present(row: Record<string, unknown>): Record<string, unknown> {
  const { storageKey: _storageKey, ...rest } = row;
  return rest;
}

const getRoute = defineRoute(
  { operationId: 'documents.list', auth: true, params: z.object({}) },
  async ({ auth, db, request, requestId }) => {
    const query = validateQuery(LIST_QUERY, request);
    const rows = await listDocuments(db, auth.userId, query.pageSize);
    return dataResponse(
      {
        data: rows.map((row) => present(row)),
        meta: buildPageMeta(rows.length, query.page, query.pageSize),
      },
      200,
      requestId,
    );
  },
);

const postRoute = defineRoute(
  { operationId: 'documents.create', auth: true, params: z.object({}) },
  async ({ auth, db, request, requestId }) => {
    const form = await request.formData().catch(() => {
      throw AppError.validation('Send the file as multipart/form-data');
    });

    const file = form.get('file');
    if (!(file instanceof File)) {
      throw AppError.validation('A `file` part is required');
    }

    // Read against the same ceiling the storage layer enforces, so an oversized upload is
    // refused with a clear message rather than by blowing up inside the driver.
    const limit = getEnv().MAX_UPLOAD_BYTES;
    if (file.size > limit) {
      throw new AppError('PAYLOAD_TOO_LARGE', 'Uploaded file exceeds the maximum allowed size');
    }

    const fields = FIELDS.parse({
      documentKind: form.get('documentKind') ?? undefined,
      targetSection: form.get('targetSection') ?? undefined,
    });

    const row = await uploadDocument(
      db,
      auth.userId,
      {
        bytes: Buffer.from(await file.arrayBuffer()),
        originalFilename: file.name,
        declaredMimeType: file.type,
        documentKind: fields.documentKind,
        targetSection: fields.targetSection ?? null,
      },
      { requestId },
    );

    return createdResponse({ data: present(row) }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);