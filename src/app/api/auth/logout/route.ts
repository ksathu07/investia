import { defineRoute, handlerFor } from '@/server/http/route';
import { handleLogout } from '@/server/modules/auth/routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/auth/logout — revokes the current session and clears cookies. */
const route = defineRoute({ operationId: 'auth.logout', auth: true }, async ({
  db,
  auth,
  request,
  requestId,
}) => handleLogout(db, request, auth, requestId));

export const POST = handlerFor(route);