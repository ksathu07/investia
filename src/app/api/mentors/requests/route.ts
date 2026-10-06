import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse, noContentResponse } from '@/server/http/respond';
import {
  createMentorRequestSchema,
  respondMentorRequestSchema,
} from '@/server/modules/mentors/schemas';
import {
  cancelMentorRequest,
  createMentorRequest,
  listMentorRequests,
  respondToMentorRequest,
} from '@/server/modules/mentors/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/mentors/requests` — mentorship requests.
 *
 * Split by who is allowed to do what, because these are three different relationships:
 *
 *  - `GET ?scope=mine` (default) — requests the caller sent. Any signed-in user.
 *  - `GET ?scope=received` — requests addressed to the caller's mentor profile. An empty
 *    list for somebody with no profile, not 403: "you have no profile" is not an
 *    authorisation failure, it just means nothing was ever sent to them.
 *  - `POST` — send a request. Any signed-in user; asking for help requires no privilege.
 *  - `PATCH` — accept or decline. `mentor:respond`, and the service additionally refuses
 *    anyone who is not the mentor the request was addressed to.
 *  - `DELETE` — withdraw. Any signed-in user, and the service refuses anyone but the mentee.
 *
 * The capability gate and the ownership check are deliberately both present: the gate keeps
 * strangers from probing, the service check is what actually enforces "only the mentor".
 */

const getRoute = defineRoute(
  { operationId: 'mentors.requests.list', auth: true },
  async ({ auth, db, request, requestId }) => {
    const scope = new URL(request.url).searchParams.get('scope') === 'received' ? 'received' : 'mine';
    const rows = await listMentorRequests(db, auth.userId, scope);
    return dataResponse({ data: rows, meta: { total: rows.length } }, 200, requestId);
  },
);

const postRoute = defineRoute(
  { operationId: 'mentors.requests.create', auth: true },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(createMentorRequestSchema, request);
    const row = await createMentorRequest(db, auth.userId, body, { requestId });
    return dataResponse({ data: row }, 201, requestId);
  },
);

const patchRoute = defineRoute(
  { operationId: 'mentors.requests.respond', auth: requires('mentor:respond') },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(respondMentorRequestSchema, request);
    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    if (!id) {
      return dataResponse(
        { error: { code: 'VALIDATION_FAILED', message: 'A request id is required' } },
        422,
        requestId,
      );
    }

    const row = await respondToMentorRequest(
      db,
      auth.userId,
      id,
      body.accept,
      body.responseMessage,
      { requestId },
    );
    return dataResponse({ data: row }, 200, requestId);
  },
);

const deleteRoute = defineRoute(
  { operationId: 'mentors.requests.withdraw', auth: true },
  async ({ auth, db, request, requestId }) => {
    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    if (!id) {
      return dataResponse(
        { error: { code: 'VALIDATION_FAILED', message: 'A request id is required' } },
        422,
        requestId,
      );
    }

    await cancelMentorRequest(db, auth.userId, id);
    return noContentResponse(requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);
export const PATCH = handlerFor(patchRoute);
export const DELETE = handlerFor(deleteRoute);