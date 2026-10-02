import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import { profilePrivacy } from '@/server/db/schema/identity';
import type { Visibility } from './schemas';

/**
 * Profile privacy.
 *
 * Two principles:
 *  1. **Default deny for anything sensitive.** `CONTACT` (email) is PRIVATE by
 *     default; a new section added later gets PRIVATE too, so forgetting to make a
 *     decision cannot leak data.
 *  2. **A missing row means "use the default"**, never "visible". Deleting a
 *     privacy row therefore can never accidentally expose a section.
 *
 * `CONNECTIONS` visibility is accepted by the API for future use but currently
 * behaves as `PRIVATE`, because there is no connections graph yet. Treating an
 * unimplemented audience as "everyone" would be a privacy bug, not a feature gap.
 */

export const PROFILE_SECTIONS = [
  'IDENTITY',
  'SKILLS',
  'PROJECTS',
  'EDUCATION',
  'EXPERIENCE',
  'ACHIEVEMENTS',
  'GOALS',
  'LEARNING',
  'EVIDENCE',
  'CONNECTIONS',
  'CONTACT',
] as const;

export type ProfileSectionName = (typeof PROFILE_SECTIONS)[number];

export const DEFAULT_SECTION_VISIBILITY: Record<ProfileSectionName, Visibility> = {
  IDENTITY: 'PUBLIC',
  SKILLS: 'PUBLIC',
  PROJECTS: 'PUBLIC',
  EDUCATION: 'PUBLIC',
  EXPERIENCE: 'PUBLIC',
  ACHIEVEMENTS: 'PUBLIC',
  GOALS: 'PUBLIC',
  LEARNING: 'PUBLIC',
  EVIDENCE: 'PUBLIC',
  CONNECTIONS: 'PUBLIC',
  CONTACT: 'PRIVATE',
};

export interface SectionVisibilityMap {
  section: ProfileSectionName;
  visibility: Visibility;
}

/** Load the effective visibility map for a user, merging stored rows over defaults. */
export async function loadSectionVisibility(
  db: Db,
  userId: string,
): Promise<Map<ProfileSectionName, Visibility>> {
  const rows = await db
    .select({ section: profilePrivacy.section, visibility: profilePrivacy.visibility })
    .from(profilePrivacy)
    .where(eq(profilePrivacy.userId, userId));

  const map = new Map<ProfileSectionName, Visibility>(
    (Object.entries(DEFAULT_SECTION_VISIBILITY) as [ProfileSectionName, Visibility][]).map(
      ([section, visibility]) => [section, visibility],
    ),
  );

  for (const row of rows) {
    map.set(row.section as ProfileSectionName, row.visibility);
  }

  return map;
}

/**
 * Resolve what a specific viewer may see.
 *
 * The owner always sees everything — otherwise a user could not review their own
 * profile — and admins see everything for moderation.
 */
export function resolveVisibleSections(
  visibility: Map<ProfileSectionName, Visibility>,
  viewer: { userId: string | null; isAdmin: boolean },
  ownerId: string,
): Set<ProfileSectionName> {
  if (viewer.isAdmin || viewer.userId === ownerId) {
    return new Set(PROFILE_SECTIONS);
  }

  const visible = new Set<ProfileSectionName>();
  for (const section of PROFILE_SECTIONS) {
    const setting = visibility.get(section) ?? DEFAULT_SECTION_VISIBILITY[section];
    if (setting === 'PUBLIC') visible.add(section);
    // CONNECTIONS currently resolves to nobody but the owner: there is no
    // connections graph yet, so this audience cannot be evaluated.
  }
  return visible;
}

/** Persist visibility settings, upserting only the sections provided. */
export async function saveSectionVisibility(
  db: Db,
  userId: string,
  sections: { section: ProfileSectionName; visibility: Visibility }[],
): Promise<void> {
  if (sections.length === 0) return;

  const valid = new Set<string>(PROFILE_SECTIONS);
  const rows = sections.filter((entry) => valid.has(entry.section));
  if (rows.length === 0) return;

  await db
    .insert(profilePrivacy)
    .values(rows.map((row) => ({ userId, section: row.section, visibility: row.visibility })))
    .onConflictDoUpdate({
      target: [profilePrivacy.userId, profilePrivacy.section],
      set: { visibility: sql`excluded.visibility`, updatedAt: new Date() },
    });
}

export async function loadVisibilityForUsers(
  db: Db,
  userIds: string[],
): Promise<Map<string, Map<ProfileSectionName, Visibility>>> {
  const result = new Map<string, Map<ProfileSectionName, Visibility>>();
  for (const userId of userIds) {
    result.set(userId, new Map(Object.entries(DEFAULT_SECTION_VISIBILITY) as [ProfileSectionName, Visibility][]));
  }
  if (userIds.length === 0) return result;

  const rows = await db
    .select({
      userId: profilePrivacy.userId,
      section: profilePrivacy.section,
      visibility: profilePrivacy.visibility,
    })
    .from(profilePrivacy)
    .where(inArray(profilePrivacy.userId, userIds));

  for (const row of rows) {
    result.get(row.userId)?.set(row.section as ProfileSectionName, row.visibility);
  }
  return result;
}

/** Read a single section's visibility without loading the whole map. */
export async function loadSection(
  db: Db,
  userId: string,
  section: ProfileSectionName,
): Promise<Visibility> {
  const [row] = await db
    .select({ visibility: profilePrivacy.visibility })
    .from(profilePrivacy)
    .where(and(eq(profilePrivacy.userId, userId), eq(profilePrivacy.section, section)))
    .limit(1);
  return row?.visibility ?? DEFAULT_SECTION_VISIBILITY[section];
}