import { toNextHandler } from '@/server/modules/profile/section-routes';
import { achievementHandlers } from '@/server/modules/profile/sections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `/api/achievements` — list and create.
 *
 * Always scoped to the session user: there is no userId parameter anywhere in the
 * request, so this route cannot be pointed at somebody else's record.
 */
export const GET = toNextHandler(achievementHandlers.list);
export const POST = toNextHandler(achievementHandlers.create);
