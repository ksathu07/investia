import { toNextHandler } from '@/server/modules/profile/section-routes';
import { achievementHandlers } from '@/server/modules/profile/sections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `/api/achievements/:id` — read, update or delete one of the caller's own records. */
export const GET = toNextHandler(achievementHandlers.get);
export const PATCH = toNextHandler(achievementHandlers.update);
export const DELETE = toNextHandler(achievementHandlers.remove);
