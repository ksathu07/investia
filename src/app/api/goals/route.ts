import { toNextHandler } from '@/server/modules/profile/section-routes';
import { goalHandlers } from '@/server/modules/profile/sections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/goals` — list and create.
 *
 * Always scoped to the session user: there is no userId parameter anywhere in the
 * request, so this route cannot be pointed at somebody else's record.
 */
export const GET = toNextHandler(goalHandlers.list);
export const POST = toNextHandler(goalHandlers.create);
