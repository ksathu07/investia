import { defineRoute, handlerFor } from '@/server/http/route';
import { validateJsonBody, validateQuery } from '@/server/http/validate';
import { dataResponse, noContentResponse } from '@/server/http/respond';
import { z } from 'zod';
import { buildPageMeta } from '@/server/lib/pagination';
import {
  archiveThread,
  closeThread,
  getThread,
  listParticipants,
  postMessage,
} from '@/server/modules/messaging/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/messages/:id` — one conversation.
 *
 * `GET` returns the thread with its messages and marks it read. A non-participant gets
 * `404`, never `403`: a `403` would confirm the conversation is real, which is exactly
 * what a closed circle is meant to prevent.
 *
 * `POST` replies. Refused on a closed thread.
 * `PATCH` closes the thread; any participant may.
 * `DELETE` archives it **for the caller only** — it does not close it and does not hide it
 * from the other participants, which would be a much larger action than the name suggests.
 */

const THREAD_PARAMS = z.object({ id: z.string().uuid('Invalid conversation id') });

const LIST_QUERY = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

const POST_BODY = z.object({ body: z.string().trim().min(1).max(10_000) }).strict();

const getRoute = defineRoute(
  { operationId: 'messages.get', auth: true, params: THREAD_PARAMS },
  async ({ auth, db, request, params, requestId }) => {
    const query = validateQuery(LIST_QUERY, request);
    const result = await getThread(db, auth.userId, params.id, {
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });

    return dataResponse(
      {
        data: {
          thread: result.thread,
          participants: await listParticipants(db, auth.userId, params.id),
          messages: result.messages.map((message) => ({
            ...message,
            // A removed message keeps its row so the thread reads as "removed by a
            // moderator". The body is withheld rather than the row deleted.
            body: message.isRemoved ? '' : message.body,
          })),
        },
        meta: buildPageMeta(result.total, query.page, query.pageSize),
      },
      200,
      requestId,
    );
  },
);

const postRoute = defineRoute(
  { operationId: 'messages.reply', auth: true, params: THREAD_PARAMS },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(POST_BODY, request);
    const row = await postMessage(db, auth.userId, params.id, body.body);
    return dataResponse({ data: { ...row, body: row.body } }, 201, requestId);
  },
);

const patchRoute = defineRoute(
  { operationId: 'messages.close', auth: true, params: THREAD_PARAMS },
  async ({ auth, db, params, requestId }) =>
    dataResponse({ data: await closeThread(db, auth.userId, params.id) }, 200, requestId),
);

const deleteRoute = defineRoute(
  { operationId: 'messages.archive', auth: true, params: THREAD_PARAMS },
  async ({ auth, db, params, requestId }) => {
    await archiveThread(db, auth.userId, params.id);
    return noContentResponse(requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);
export const PATCH = handlerFor(patchRoute);
export const DELETE = handlerFor(deleteRoute);