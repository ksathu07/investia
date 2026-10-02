import { toNextHandler } from '@/server/modules/profile/section-routes';
import { educationHandlers } from '@/server/modules/profile/sections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `/api/education/:id` — read, update or delete one of the caller's own records. */
export const GET = toNextHandler(educationHandlers.get);
export const PATCH = toNextHandler(educationHandlers.update);
export const DELETE = toNextHandler(educationHandlers.remove);