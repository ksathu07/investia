import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { removeMessage } from '@/server/modules/messaging/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/admin/messages/:id/remove` — hide a message body under moderation.
 *
 * `moderation:manage` is required here and re-checked in the service. The route guard is
 * the fast path; the service check is the one that holds, because every other function in
 * messaging authorizes against participation and this one does not — so it is also the one
 * a future caller could plausibly wire up wrongly.
 *
 * The reason is mandatory. "This message has been removed" tells a participant nothing they
 * can act on and, worse, invites them to assume the worst about whoever wrote it.
 *
 * Note what this does *not* do: it does not grant the moderator read access to the thread.
 * Someone who can delete messages from any conversation on the platform should not
 * consequently be able to read them.
 */

const REMOVE_PARAMS = z.object({ id: z.string().uuid('Invalid message id') });

const REMOVE_BODY = z
  .object({ reason: z.string().trim().min(10).max(500) })
  .strict()
  .refine((value) => value.reason.length >= 10, {
    message: 'Give a reason the participants could read',
    path: ['reason'],
  });

const postRoute = defineRoute(
  { operationId: 'admin.messages.remove', auth: requires('moderation:manage'), params: REMOVE_PARAMS },
  async ({ auth, db, request, params, requestId }) => {
    const body = await validateJsonBody(REMOVE_BODY, request);
    const row = await removeMessage(db, auth.userId, params.id, body.reason, { requestId });
    // The body comes back blanked even to the moderator: nothing downstream should be able
    // to copy moderated content out of this response.
    return dataResponse({ data: { ...row, body: '' } }, 200, requestId);
  },
);

export const POST = handlerFor(postRoute);