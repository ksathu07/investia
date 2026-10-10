import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { projects } from '../../db/schema/projects';
import {
  getProfileRow,
  listAchievements,
  listEducation,
  listExperiences,
  listGoals,
  listLinks,
  loadIdentityByHandle,
  visibleSectionsFor,
} from './service';
import { listUserSkills } from '../skills/service';
import type { ProfileSectionName } from './privacy';

/**
 * The public read model.
 *
 * Extracted from the route so the page and the API cannot drift apart. That matters more
 * here than it would for an ordinary read model: **this function is where privacy is
 * enforced**, and two implementations of "what may a stranger see" is two chances for one of
 * them to be more generous than the other. The looser one is the one that ships.
 *
 * A hidden section is omitted from the result entirely rather than sent-and-hidden. A
 * payload that contains private data plus a UI that declines to render it is not privacy:
 * it is privacy with the data still in the response, one devtools panel away.
 */

export interface PublicProfilePayload {
  handle: string;
  displayName: string;
  /** Exactly what the viewer may see, so the UI can say so rather than guess. */
  visibleSections: ProfileSectionName[];
  identity?: {
    headline: string | null;
    bio: string | null;
    avatarUrl: string | null;
    location: string | null;
    timezone: string | null;
    currentFocus: string | null;
    interests: string[];
    languages: string[];
    profileCompletion: number;
  };
  links?: unknown[];
  education?: unknown[];
  experiences?: unknown[];
  achievements?: unknown[];
  goals?: unknown[];
  projects?: unknown[];
  skills?: unknown[];
}

export async function loadPublicProfile(
  db: Db,
  handle: string,
  viewer: { userId: string | null; isAdmin: boolean },
): Promise<PublicProfilePayload> {
  const identity = await loadIdentityByHandle(db, handle);

  const visible = await visibleSectionsFor(db, identity.userId, {
    userId: viewer.userId,
    isAdmin: viewer.isAdmin,
  });

  const payload: PublicProfilePayload = {
    handle: identity.handle,
    displayName: identity.displayName,
    visibleSections: [...visible],
  };

  if (visible.has('IDENTITY')) {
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
    const rows = await db
      .select({
        id: projects.id,
        slug: projects.slug,
        title: projects.title,
        summary: projects.summary,
        status: projects.status,
        technologies: projects.technologies,
        milestoneProgressPercent: projects.milestoneProgressPercent,
        // About the project's delivery, not about a person. Labelled that way in the UI so
        // a number called `healthScore` is never read as an assessment of somebody.
        healthScore: projects.healthScore,
        updatedAt: projects.updatedAt,
      })
      .from(projects)
      .where(eq(projects.ownerId, identity.userId))
      .limit(20);
    payload.projects = rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
  }

  if (visible.has('SKILLS')) payload.skills = await listUserSkills(db, identity.userId);

  return payload;
}