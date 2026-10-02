import { eq } from 'drizzle-orm';
import { defineRoute, handlerFor } from '@/server/http/route';
import { isSuperuser } from '@/server/auth/policy';
import { dataResponse } from '@/server/http/respond';
import { handleParamSchema } from '@/server/modules/profile/schemas';
import {
  listAchievements,
  listEducation,
  listExperiences,
  listGoals,
  listLinks,
  loadIdentityByHandle,
  visibleSectionsFor,
} from '@/server/modules/profile/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/profiles/:handle` — public profile, filtered by the owner's privacy
 * settings.
 *
 * Two invariants:
 *  - The payload is built **section by section**. A hidden section is omitted from
 *    the response entirely, rather than sent and hidden by the client. A payload that
 *    merely contains private data and a UI that declines to render it is not privacy.
 *  - Contact details are never part of the public read model at all.
 */

const route = defineRoute(
  { operationId: 'profile.public', params: handleParamSchema },
  async ({ params, db, auth }) => {
    const identity = await loadIdentityByHandle(db, params.handle);

    const visible = await visibleSectionsFor(db, identity.userId, {
      userId: auth.userId,
      isAdmin: isSuperuser(auth),
    });

    const payload: Record<string, unknown> = {
      handle: identity.handle,
      displayName: identity.displayName,
      visibleSections: [...visible],
    };

    if (visible.has('IDENTITY')) {
      const { getProfileRow } = await import('@/server/modules/profile/service');
      const profile = await getProfileRow(db, identity.userId);
      payload.identity = {
        headline: profile?.headline ?? null,
        bio: profile?.bio ?? null,
        avatarUrl: profile?.avatarUrl ?? null,
        location: profile?.location ?? null,
        timezone: profile?.timezone ?? null,
        currentFocus: profile?.currentFocus ?? null,
        interests: profile?.interests ?? [],
        languages: profile?.languages ?? [],
        profileCompletion: profile?.profileCompletion ?? 0,
      };
      payload.links = await listLinks(db, identity.userId);
    }

    if (visible.has('EDUCATION')) payload.education = await listEducation(db, identity.userId);
    if (visible.has('EXPERIENCE')) payload.experiences = await listExperiences(db, identity.userId);
    if (visible.has('ACHIEVEMENTS')) payload.achievements = await listAchievements(db, identity.userId);
    if (visible.has('GOALS')) payload.goals = await listGoals(db, identity.userId);

    if (visible.has('PROJECTS')) {
      const { projects } = await import('@/server/db/schema/projects');
      const rows = await db
        .select({
          id: projects.id,
          slug: projects.slug,
          title: projects.title,
          summary: projects.summary,
          status: projects.status,
          technologies: projects.technologies,
          milestoneProgressPercent: projects.milestoneProgressPercent,
          healthScore: projects.healthScore,
          updatedAt: projects.updatedAt,
        })
        .from(projects)
        .where(eq(projects.ownerId, identity.userId))
        .limit(20);
      payload.projects = rows.map((row) => ({
        ...row,
        updatedAt: row.updatedAt.toISOString(),
      }));
    }

    if (visible.has('SKILLS')) {
      const { listUserSkills } = await import('@/server/modules/skills/service');
      payload.skills = await listUserSkills(db, identity.userId);
    }

    return dataResponse({ data: payload }, 200);
  },
);

export const GET = handlerFor(route);