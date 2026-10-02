import { defineRoute, handlerFor, requires } from '@/server/http/route';
import { validateJsonBody, validateQuery } from '@/server/http/validate';
import { createdResponse, dataResponse } from '@/server/http/respond';
import { isSuperuser } from '@/server/auth/policy';
import { buildPageMeta } from '@/server/lib/pagination';
import { createProjectSchema, listProjectsQuerySchema } from '@/server/modules/projects/schemas';
import { createProject, listProjects } from '@/server/modules/projects/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/projects`
 *
 * `GET` is public by default (`publicOnly=true`) and returns derived progress and
 * health alongside the row — those numbers come from the same computation the
 * dashboard uses, so a client cannot disagree with the server about them.
 *
 * `POST` creates a project owned by the caller, who is also inserted as its OWNER
 * member in the same transaction.
 */

const getRoute = defineRoute({ operationId: 'projects.list' }, async ({ request, db, auth }) => {
  const query = validateQuery(listProjectsQuerySchema, request);
  // A non-admin asking for other people's private projects gets only their own.
  const effective =
    query.ownerId && query.ownerId !== auth.userId && !isSuperuser(auth)
      ? { ...query, publicOnly: 'true' as const }
      : query;

  const { rows, total } = await listProjects(db, effective);
  return dataResponse(
    { data: rows, meta: buildPageMeta(total, query.page, query.pageSize) },
    200,
  );
});

const postRoute = defineRoute(
  { operationId: 'projects.create', auth: requires('projects:create') },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(createProjectSchema, request);
    const project = await createProject(db, auth.userId, body, { requestId });
    return createdResponse({ data: project }, 201, requestId);
  },
);

export const GET = handlerFor(getRoute);
export const POST = handlerFor(postRoute);