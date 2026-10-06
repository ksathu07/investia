import { defineRoute, handlerFor } from '@/server/http/route';
import { validateJsonBody, validateQuery } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { buildPageMeta } from '@/server/lib/pagination';
import { createThread, listThreads } from '@/server/modules/messaging/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/messages` — the caller's conversations.
 *
 * There is no `:userId` and no way to list somebody else's threads. A thread is a closed
 * circle, and this endpoint is only ever the caller's own view of it.
 *
 * `?archived=true` includes threads the caller has hidden from their own list. Archiving
 * is per participant, so including them here affects nobody else.
 *
 * `POST` opens a thread with explicit participants. The creator is added automatically —
 * a thread you cannot see is not something anybody should be able to create.
 */

const LIST_QUERY = z.object({
  archived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const CREATE_BODY = z
  .object({
    kind: z.enum(['DIRECT', 'MENTORSHIP', 'SUPPORT', 'PROJECT']).optional(),
    subject: z.string().trim().max(200).nullish(),
    contextType: z.string().trim().max(48).nullish(),
    contextId: z.string().uuid().nullish(),
    participantIds: z.array(z.string().uuid()).max(50),
    initialMessage: z.string().trim().min(1).max(10_000).optional(),
  })
  .strict();

const getRoute = defineRoute(
  { operationId: 'messages.list', auth: true, params: z.object({}) },
  async ({ auth, db, request, requestId }) => {
    const query = validateQuery(LIST_QUERY, request);
    const { rows, total } = await listThreads(db, auth.userId, {
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
      includeArchived: query.archived,
    });

    return dataResponse(
      { data: rows, meta: buildPageMeta(total, query.page, query.pageSize) },
      200,
      requestId,
    );
  },
);

const postRoute = defineRoute(
  { operationId: 'messages.create', auth: true, params: z.object({}) },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(CREATE_BODY, request);
    const id = await createThread(db, auth.userId, body);
    return dataResponse({ data: { id } }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);