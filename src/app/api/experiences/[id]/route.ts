import { toNextHandler } from '@/server/modules/profile/section-routes';
import { experienceHandlers } from '@/server/modules/profile/sections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `/api/experiences/:id` — read, update or delete one of the caller's own records. */
export const GET = toNextHandler(experienceHandlers.get);
export const PATCH = toNextHandler(experienceHandlers.update);
export const DELETE = toNextHandler(experienceHandlers.remove);
