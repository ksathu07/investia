import { defineRoute, handlerFor } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { handleRegister } from '@/server/modules/auth/routes';
import { registerSchema } from '@/server/modules/auth/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/auth/register
 *
 * Creates the account, profile and role rows in one transaction, issues a session
 * and sends a verification email. The email is sent by a background job so a mail
 * failure can never roll back a successful registration.
 */
const route = defineRoute({ operationId: 'auth.register', rateLimit: 'auth' }, async ({
  request,
  db,
  requestId,
}) => {
  const body = await validateJsonBody(registerSchema, request);
  return handleRegister(db, request, body, requestId);
});

export const POST = handlerFor(route);