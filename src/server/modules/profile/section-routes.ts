import type { NextResponse } from 'next/server';
import type { ZodType } from 'zod';
import type { Capability } from '../../auth/capabilities';
import { createdResponse, dataResponse, noContentResponse } from '../../http/respond';
import { defineRoute, requires } from '../../http/route';
import { validateJsonBody } from '../../http/validate';
import type { Db } from '../../db/client';

/**
 * Route factory for the user-owned profile sections.
 *
 * Education, experience, achievements and goals all have the identical shape:
 * list my own, create, read one, update, delete — always scoped to the session user.
 * Building them from one factory has two benefits that matter more than DRY:
 *
 *  1. **The `userId` can never be supplied by the client.** There is no parameter
 *     for it, so no future edit can introduce an IDOR by forgetting to scope a query.
 *  2. **Every section behaves identically.** A capability check, validation, an audit
 *     trail and derived-value recomputation happen the same way in all four.
 *
 * The database specifics stay in the closures passed in by each section, so this
 * factory never needs a generic table parameter (which Drizzle does not support).
 */

export interface SectionRouteConfig<TCreate, TUpdate> {
  /** Operation prefix, e.g. `education` → `education.list`. */
  operation: string;
  capability: Capability;
  createSchema: ZodType<TCreate>;
  updateSchema: ZodType<TUpdate>;
  /** Run after any mutation, to recompute derived profile values. */
  afterMutation: (db: Db, userId: string) => Promise<unknown>;
  list: (db: Db, userId: string) => Promise<unknown>;
  get: (db: Db, userId: string, id: string) => Promise<unknown>;
  create: (db: Db, userId: string, input: TCreate) => Promise<unknown>;
  update: (db: Db, userId: string, id: string, input: TUpdate) => Promise<unknown>;
  remove: (db: Db, userId: string, id: string) => Promise<void>;
}

export interface SectionHandlers {
  list: (request: Request, context?: unknown) => Promise<NextResponse>;
  create: (request: Request, context?: unknown) => Promise<NextResponse>;
  get: (request: Request, context?: unknown) => Promise<NextResponse>;
  update: (request: Request, context?: unknown) => Promise<NextResponse>;
  remove: (request: Request, context?: unknown) => Promise<NextResponse>;
}

export function buildSectionRoutes<TCreate, TUpdate>(
  config: SectionRouteConfig<TCreate, TUpdate>,
): SectionHandlers {
  const list = defineRoute(
    { operationId: `${config.operation}.list`, auth: true },
    async ({ auth, db }) => dataResponse({ data: await config.list(db, auth.userId) }, 200),
  );

  const create = defineRoute(
    { operationId: `${config.operation}.create`, auth: requires(config.capability) },
    async ({ auth, db, request }) => {
      const input = await validateJsonBody(config.createSchema, request);
      const row = await config.create(db, auth.userId, input);
      await config.afterMutation(db, auth.userId);
      return createdResponse({ data: row }, 201);
    },
  );

  const get = defineRoute(
    { operationId: `${config.operation}.get`, auth: true },
    async ({ auth, db, params }) =>
      dataResponse({ data: await config.get(db, auth.userId, (params as unknown as { id: string }).id) }, 200),
  );

  const update = defineRoute(
    { operationId: `${config.operation}.update`, auth: requires(config.capability) },
    async ({ auth, db, request, params }) => {
      const id = (params as unknown as { id: string }).id;
      const input = await validateJsonBody(config.updateSchema, request);
      // Read first so a foreign id returns 404 before any write is attempted.
      await config.get(db, auth.userId, id);
      const row = await config.update(db, auth.userId, id, input);
      await config.afterMutation(db, auth.userId);
      return dataResponse({ data: row }, 200);
    },
  );

  const remove = defineRoute(
    { operationId: `${config.operation}.delete`, auth: requires(config.capability) },
    async ({ auth, db, params }) => {
      await config.remove(db, auth.userId, (params as unknown as { id: string }).id);
      await config.afterMutation(db, auth.userId);
      return noContentResponse();
    },
  );

  return {
    list: async (request, context) => list(request, context),
    create: async (request, context) => create(request, context),
    get: async (request, context) => get(request, context),
    update: async (request, context) => update(request, context),
    remove: async (request, context) => remove(request, context),
  };
}

/** Adapt a `SectionHandlers` entry to the `(request, { params })` shape Next.js passes. */
export function toNextHandler(
  handler: (request: Request, context?: unknown) => Promise<NextResponse>,
): (request: Request, context?: { params: Promise<{ id: string }> }) => Promise<NextResponse> {
  return async (request, context) => {
    const params = context ? await context.params : { id: '' };
    return handler(request, params);
  };
}