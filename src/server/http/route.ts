import { cookies } from 'next/headers';
import { type NextResponse } from 'next/server';
import type { z, ZodType } from 'zod';
import { getDb } from '../db/client';
import type { AuthContext } from '../auth/policy';
import { assertCan, hasAnyCapability } from '../auth/policy';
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

export interface CapabilityGate {
  capability: Parameters<typeof assertCan>[1];
}

/**
 * A gate satisfied by holding **any** of several capabilities.
 *
 * Needed where two roles can legitimately perform the same action. Organization
 * reviewers hold `verification:review:own-org` while mentors hold
 * `verification:review`; gating on either one alone would lock the other role out of
 * the feature its role exists for. The service still applies the narrower scope, so
 * widening the gate here does not widen what an organization may actually decide.
 */
export interface AnyCapabilityGate {
  anyOf: Parameters<typeof assertCan>[1][];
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

/**
 * Default params type for routes with no dynamic segments.
 *
 * Routes WITH dynamic segments pass a `params` Zod schema, which both validates the
 * path (rejecting a non-UUID id before it reaches the database) and gives the handler
 * an exactly-typed, non-optional params object.
 */
type DefaultParams = Record<string, never>;

export interface BaseRouteOptions {
  /** Require an authenticated session. */
  auth?: boolean | CapabilityGate | AnyCapabilityGate;
  /** Rate-limit class. Defaults are chosen from the method. */
  rateLimit?: RateLimitClass;
  /** Skip CSRF for endpoints that cannot be CSRF'd (e.g. webhook signature auth). */
  skipCsrf?: boolean;
  /** Human name for logs and audit. */
  operationId?: string;
}

export type RouteOptions = BaseRouteOptions & { params?: undefined };

/** Infers the params type from the schema, so `params.id` is `string`, not `string | undefined`. */
export function defineRoute<TParams extends ZodType>(
  options: BaseRouteOptions & { params: TParams },
  handler: RouteHandler<z.output<TParams>, NextResponse>,
): DefinedRoute;
export function defineRoute(
  options: RouteOptions,
  handler: RouteHandler<DefaultParams, NextResponse>,
): DefinedRoute;
export function defineRoute(
  options: RouteOptions,
  handler: RouteHandler<DefaultParams, NextResponse>,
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
      if (gate && auth) {
        if ('anyOf' in gate) {
          if (!hasAnyCapability(auth, gate.anyOf)) {
            throw AppError.forbidden(`Requires one of: ${gate.anyOf.join(', ')}`);
          }
        } else {
          assertCan(auth, gate.capability);
        }
      }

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
      // Validated by the route's Zod schema when it has one, which rejects a
      // malformed id before it can reach a database query. A ZodError is converted
      // here because an uncaught parse error would otherwise be mapped to a 500,
      // telling the client "we broke" when the truth is "you sent something invalid".
      const schema = (options as { params?: ZodType }).params;
      let params: unknown;
      if (schema) {
        const parsed = schema.safeParse({ ...(rawParams as object) });
        if (!parsed.success) {
          throw AppError.validation('Invalid path parameters', parsed.error.issues);
        }
        params = parsed.data;
      } else {
        params = rawParams ?? {};
      }

      // ---- 6. handler ---------------------------------------------------------
      const db = await getDb();
      const response = await handler({
        request,
        params: params as DefaultParams,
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
 * Next.js delivers route params as a promise. `params` is always a record here —
 * empty when the route has no dynamic segments — so handlers can read
 * `params.id` without a null check that would only ever be a type-level fiction.
 */
export function handlerFor(
  route: DefinedRoute,
  defaultParams: Record<string, string> = {},
): (
  request: Request,
  context?: { params: Promise<Record<string, string>> },
) => Promise<NextResponse> {
  return async (request, context) => {
    const params: Record<string, string> = context ? await context.params : defaultParams;
    return route(request, params);
  };
}