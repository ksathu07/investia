import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody, validateQuery } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { listNotifications, markRead, unreadCount } from '@/server/modules/notifications/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/notifications` — the caller's own notifications, newest first.
 *
 * Self-scoped with no `:userId` parameter. There is no route by which one person could
 * read another's notifications, which matters more here than for most resources: these
 * rows reveal who is reviewing their claims and which mentors they have approached.
 *
 * `?unread=true` filters to unread. The unread count travels in `meta` so the client does
 * not need a second request to badge an icon.
 */

const LIST_QUERY = z.object({
  unread: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const getRoute = defineRoute(
  { operationId: 'notifications.list', auth: requires('notifications:read') },
  async ({ auth, db, request, requestId }) => {
    const query = validateQuery(LIST_QUERY, request);

    const { rows, total } = await listNotifications(db, auth.userId, {
      unreadOnly: query.unread,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });

    return dataResponse(
      {
        data: rows,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          unread: await unreadCount(db, auth.userId),
        },
      },
      200,
      requestId,
    );
  },
);

export const GET = handlerFor(getRoute);

/**
 * `PATCH /api/notifications` — mark notifications read.
 *
 * The body is a list of ids. There is no "mark all" and no user parameter: marking is
 * scoped by user id **inside the UPDATE**, so a call carrying somebody else's id updates
 * zero rows rather than their inbox.
 *
 * The response reports how many were actually changed. Requesting an already-read
 * notification is not an error and not a false success — it simply changes nothing, and
 * saying so lets a client retry a batch without guessing.
 */

const MARK_READ_BODY = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
});

const patchRoute = defineRoute(
  { operationId: 'notifications.read', auth: requires('notifications:read') },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(MARK_READ_BODY, request);
    const marked = await markRead(db, auth.userId, body.ids);

    return dataResponse(
      { data: { marked }, meta: { unread: await unreadCount(db, auth.userId) } },
      200,
      requestId,
    );
  },
);

export const PATCH = handlerFor(patchRoute);