import { defineRoute, handlerFor } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse, noContentResponse } from '@/server/http/respond';
import { z } from 'zod';
import {
  applyExtraction,
  discardExtraction,
  extractDocument,
  getExtraction,
} from '@/server/modules/documents/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/documents/:id/extraction` — proposals, and the user's decision about them.
 *
 *  - `GET`    the proposals, each with the exact line it came from
 *  - `POST`   run the parser
 *  - `PATCH`  apply the ones the user accepted
 *  - `DELETE` throw the proposals away
 *
 * `PATCH` takes **indices**, not values. A caller that could pass values back could apply a
 * proposal the user never actually saw, which would make the review UI decorative. Indices
 * mean what gets written is exactly what was rendered.
 *
 * Everything written is self-reported. This route cannot raise anybody's trust level, and
 * that is the whole design: an uploaded CV is the claimant describing themselves, so it is
 * exactly as trustworthy as their word.
 */

const EXTRACTION_PARAMS = z.object({ id: z.string().uuid('Invalid document id') });

const APPLY_BODY = z
  .object({
    accepted: z.object({
      skill: z.array(z.number().int().min(0)).max(200).optional(),
      education: z.array(z.number().int().min(0)).max(100).optional(),
      experience: z.array(z.number().int().min(0)).max(100).optional(),
    }),
    rejected: z
      .object({
        skill: z.array(z.number().int().min(0)).max(200).optional(),
        education: z.array(z.number().int().min(0)).max(100).optional(),
        experience: z.array(z.number().int().min(0)).max(100).optional(),
      })
      .optional(),
  })
  .strict();

const getRoute = defineRoute(
  { operationId: 'documents.extraction.get', auth: true, params: EXTRACTION_PARAMS },
  async ({ auth, db, params, requestId }) => {
    const extraction = await getExtraction(db, auth.userId, params.id);
    return dataResponse(
      {
        data: {
          id: extraction.id,
          status: extraction.status,
          language: extraction.language,
          proposals: extraction.proposals,
          fieldsAccepted: extraction.fieldsAccepted,
          fieldsRejected: extraction.fieldsRejected,
        },
      },
      200,
      requestId,
    );
  },
);

const postRoute = defineRoute(
  { operationId: 'documents.extraction.run', auth: true, params: EXTRACTION_PARAMS },
  async ({ auth, db, params, requestId }) => {
    const { document, extractionId } = await extractDocument(db, auth.userId, params.id);
    return dataResponse({ data: { id: extractionId, documentStatus: document.status } }, 201, requestId);
  },
);

const patchRoute = defineRoute(
  { operationId: 'documents.extraction.apply', auth: true, params: EXTRACTION_PARAMS },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(APPLY_BODY, request);
    const result = await applyExtraction(db, auth.userId, params.id, {
      accepted: body.accepted,
      rejected: body.rejected,
      requestId,
    });
    return dataResponse({ data: result }, 200, requestId);
  },
);

const deleteRoute = defineRoute(
  { operationId: 'documents.extraction.discard', auth: true, params: EXTRACTION_PARAMS },
  async ({ auth, db, params, requestId }) => {
    await discardExtraction(db, auth.userId, params.id);
    return noContentResponse(requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);
export const PATCH = handlerFor(patchRoute);
export const DELETE = handlerFor(deleteRoute);