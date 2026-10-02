import { toNextHandler } from '@/server/modules/profile/section-routes';
import { goalHandlers } from '@/server/modules/profile/sections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `/api/goals/:id` — read, update or delete one of the caller's own records. */
export const GET = toNextHandler(goalHandlers.get);
export const PATCH = toNextHandler(goalHandlers.update);
export const DELETE = toNextHandler(goalHandlers.remove);
