import { defineRoute, handlerFor } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { handleLogin } from '@/server/modules/auth/routes';
import { loginSchema } from '@/server/modules/auth/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/auth/login
 *
 * Rate limited on the `auth` bucket (per IP for anonymous callers), returns an
 * identical error for unknown accounts and wrong passwords, and applies lockout
 * with progressive delay after repeated failures.
 */
const route = defineRoute({ operationId: 'auth.login', rateLimit: 'auth' }, async ({
  request,
  db,
  requestId,
}) => {
  const body = await validateJsonBody(loginSchema, request);
  return handleLogin(db, request, body, requestId);
});

export const POST = handlerFor(route);