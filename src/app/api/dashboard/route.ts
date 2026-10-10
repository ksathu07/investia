import { defineRoute, handlerFor } from '@/server/http/route';
import { dataResponse } from '@/server/http/respond';
import { z } from 'zod';
import { buildDashboard } from '@/server/modules/dashboard/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/dashboard` — the caller's own overview.
 *
 * There is no `:userId` and no way to request somebody else's. A dashboard that can show
 * another person's numbers is a ranking table, and this platform does not have one.
 *
 * The response has no headline number, and that is the design rather than an omission. The
 * centre of it is the split between what somebody else has checked and what is the
 * caller's own word — the same distinction the verification layer exists to make — plus gaps
 * that are each a fact about a specific record with a specific next step.
 */

const getRoute = defineRoute(
  { operationId: 'dashboard.get', auth: true, params: z.object({}) },
  async ({ auth, db, requestId }) => dataResponse({ data: await buildDashboard(db, auth.userId) }, 200, requestId),
);

export const GET = handlerFor(getRoute);