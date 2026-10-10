import { defineRoute, handlerFor } from '@/server/http/route';
import { dataResponse, noContentResponse } from '@/server/http/respond';
import { z } from 'zod';
import {
  deleteDocument,
  getDocument,
  getExtraction,
} from '@/server/modules/documents/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/documents/:id` — one of the caller's own documents.
 *
 * `404` rather than `403` for somebody else's: whether a given document exists is not a fact
 * a stranger should be able to learn by guessing ids.
 *
 * `DELETE` removes the bytes as well as the row. A row pointing at nothing is a broken
 * promise to the user; an orphaned object is invisible garbage.
 */

const DOCUMENT_PARAMS = z.object({ id: z.string().uuid('Invalid document id') });

function present(row: Record<string, unknown>): Record<string, unknown> {
  const { storageKey: _storageKey, ...rest } = row;
  return rest;
}

const getRoute = defineRoute(
  { operationId: 'documents.get', auth: true, params: DOCUMENT_PARAMS },
  async ({ auth, db, params, requestId }) => {
    const [row, extraction] = await Promise.all([
      getDocument(db, auth.userId, params.id),
      // A document with no extraction yet is not an error; the proposal panel just has
      // nothing to show.
      getExtraction(db, auth.userId, params.id).catch(() => null),
    ]);

    return dataResponse(
      {
        data: {
          ...present(row),
          extraction: extraction
            ? {
                id: extraction.id,
                status: extraction.status,
                language: extraction.language,
                // The proposals, not the raw text. The raw text is a full copy of somebody's
                // CV and the client does not need it to render a review list.
                proposals: extraction.proposals,
                fieldsAccepted: extraction.fieldsAccepted,
                fieldsRejected: extraction.fieldsRejected,
              }
            : null,
        },
      },
      200,
      requestId,
    );
  },
);

const deleteRoute = defineRoute(
  { operationId: 'documents.delete', auth: true, params: DOCUMENT_PARAMS },
  async ({ auth, db, params, requestId }) => {
    await deleteDocument(db, auth.userId, params.id);
    return noContentResponse(requestId);
  },
);

export const GET = handlerFor(getRoute);
export const DELETE = handlerFor(deleteRoute);