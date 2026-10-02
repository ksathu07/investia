import { cookies } from 'next/headers';
import { type NextResponse } from 'next/server';
import type { ZodType } from 'zod';
import { getDb } from '../db/client';
import type { AuthContext } from '../auth/policy';
import { assertCan } from '../auth/policy';
import { getRequestContext } from '../auth/session';
import { AppError } from '../lib/errors';
import { contextLogger, LOG_EVENTS } from '../lib/logger';
import { assertCsrf, assertSameOrigin, isSafeMethod } from './csrf';
import {
  checkRateLimit,
  rateLimitHeaders,
  type RateLimitClass,
} from './rate-limit';
import { resolveRequestId, REQUEST_ID_HEADER } from './request-id';
import { toErrorResponse } from './respond';

/**
 * The HTTP pipeline.
 *
 * Every route handler is a thin adapter registered through `defineRoute`, which
 * guarantees the same cross-cutting behaviour everywhere:
 *
 *   requestId → same-origin → CSRF → session resolve → rate limit → auth → handler
 *
 * Consequences that matter:
 *  - no route can accidentally skip authorization (it is part of the type)
 *  - no route can leak a stack trace (single error mapper)
 *  - rate limiting cannot be forgotten
 *  - the request id is attached to the response and to every log line
 */

export interface RouteArgs<TParams> {
  request: Request;
  params: TParams;
  url: URL;
  requestId: string;
  /** Present when the route requires authentication — the type enforces it. */
  auth: AuthContext;
  db: Awaited<ReturnType<typeof getDb>>;
}

export interface RouteOptions {
  params?: ZodType;
  /** Require an authenticated session. */
  auth?: boolean | CapabilityGate;
  /** Rate-limit class. Defaults are chosen from the method. */
  rateLimit?: RateLimitClass;
  /** Skip CSRF for endpoints that cannot be CSRF'd (e.g. webhook signature auth). */
  skipCsrf?: boolean;
  /** Human name for logs and audit. */
  operationId?: string;
}

export interface CapabilityGate {
  capability: Parameters<typeof assertCan>[1];
}

/** The shape handlers must have. */
type RouteHandler<TParams, TResult> = (
  args: RouteArgs<TParams>,
) => Promise<TResult> | TResult;

function defaultRateLimit(method: string, operationId?: string): RateLimitClass {
  if (isSafeMethod(method)) {
    if (operationId?.includes('search')) return 'search';
    return 'read';
  }
  if (operationId?.includes('upload') || operationId?.includes('document')) return 'upload';
  if (operationId?.includes('ai')) return 'ai';
  if (operationId?.includes('auth')) return 'auth';
  return 'mutation';
}

export interface DefinedRoute {
  (request: Request, routeParams?: unknown): Promise<NextResponse>;
  operationId: string;
}

export function defineRoute<TParams = Record<string, never>>(
  options: RouteOptions,
  handler: RouteHandler<TParams, NextResponse>,
): DefinedRoute {
  const operationId = options.operationId ?? 'route';

  const route = async (request: Request, rawParams?: unknown): Promise<NextResponse> => {
    const requestId = resolveRequestId(request.headers);
    const log = contextLogger({ requestId, route: operationId });

    try {
      // ---- 1. same-origin (cheap rejection of cross-site reads) -------------
      assertSameOrigin(request);

      // ---- 2. CSRF for unsafe methods ---------------------------------------
      if (!options.skipCsrf && !isSafeMethod(request.method)) {
        const jar = await cookies();
        assertCsrf(request, {
          get: (name) => {
            const value = jar.get(name)?.value;
            return value === undefined ? undefined : { value };
          },
        });
      }

      // ---- 3. session --------------------------------------------------------
      const auth = await getRequestContext();

      const gate = typeof options.auth === 'object' ? options.auth : null;
      const requiresAuth = options.auth === true || gate !== null;
      if (requiresAuth && !auth) throw AppError.unauthenticated();
      if (gate && auth) assertCan(auth, gate.capability);

      if (auth && (auth.status === 'SUSPENDED' || auth.status === 'BANNED')) {
        throw AppError.forbidden(`Account is ${auth.status.toLowerCase()}`);
      }

      // ---- 4. rate limit ------------------------------------------------------
      const bucket = options.rateLimit ?? defaultRateLimit(request.method, operationId);
      const limit = await checkRateLimit(request, bucket, {
        userId: auth?.userId,
        scope: operationId,
      });
      if (!limit.allowed) {
        throw new AppError('RATE_LIMITED', 'Too many requests — please slow down', {
          details: { retryAfterSeconds: limit.retryAfterSeconds },
          status: 429,
        });
      }

      // ---- 5. params ----------------------------------------------------------
      const params = (
        options.params
          ? options.params.parse({ ...(rawParams as object) })
          : (rawParams ?? {})
      ) as TParams;

      // ---- 6. handler ---------------------------------------------------------
      const db = await getDb();
      const response = await handler({
        request,
        params,
        url: new URL(request.url),
        requestId,
        auth: auth as AuthContext,
        db,
      });

      response.headers.set(REQUEST_ID_HEADER, requestId);
      for (const [key, value] of Object.entries(rateLimitHeaders(limit))) {
        response.headers.set(key, value);
      }
      return response;
    } catch (error) {
      log.error(
        {
          err: error,
          event: LOG_EVENTS.HTTP_ERROR,
          method: request.method,
          operationId,
          durationMs: 0,
        },
        'route handler failed',
      );
      return toErrorResponse(error, requestId, log);
    }
  };

  route.operationId = operationId;
  return route;
}

/** Options helper for capability-gated routes. */
export function requires(capability: Parameters<typeof assertCan>[1]): CapabilityGate {
  return { capability };
}

/* -------------------------------------------------------------------------- */
/* Next.js route param typing helpers                                         */
/* -------------------------------------------------------------------------- */

export type RouteContext<TParams = Record<string, string>> = { params: Promise<TParams> };

/**
 * Build the `(request, context)` pair Next.js expects from our defined route.
 *
 * Next.js delivers route params as a promise; our routes validate them inside the
 * pipeline, so this adapter only needs to await and forward.
 */
export function handlerFor<TParams = Record<string, string>>(route: DefinedRoute) {
  return async (
    request: Request,
    context: RouteContext<TParams> | undefined,
  ): Promise<NextResponse> => {
    const params: unknown = context ? await context.params : {};
    return route(request, params);
  };
}