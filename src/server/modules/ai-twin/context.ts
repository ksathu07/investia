import { createHash } from 'node:crypto';

/**
 * The twin context builder.
 *
 * Everything the AI layer is allowed to see about a person, in one deterministic,
 * allow-listed shape. Three properties are non-negotiable and each is enforced here
 * rather than left to prompt discipline:
 *
 *  1. **Allow-list, not deny-list.** Fields are copied in explicitly. A new column on a
 *     profile table cannot leak into a prompt by existing, because nothing enumerates
 *     columns generically.
 *  2. **Deterministic ordering and hashing.** Identical underlying data must produce an
 *     identical `contextHash`, or twin idempotence silently breaks: every rebuild would
 *     look like a change and the version history would fill with duplicates. That means
 *     sorting every collection by a stable key and never reading the clock.
 *  3. **No sensitive traits.** Age, gender, race, religion, disability and similar are
 *     not collected, not derivable, and not passed on. A name is not a proxy for any of
 *     them, and neither is a graduation date — so dates of birth are excluded while
 *     enrolment dates are included as evidence of activity, not as an age.
 *
 * Note what is deliberately *absent*: any grade or CGPA. Academic signal is a weak,
 * saturating input to the Phase 6 engine, and it does not belong in narrative context
 * where a model would over-weight it (INV-3).
 */

export interface TwinEvidenceFact {
  /** The evidence row's id. Used as the citation ref. */
  id: string;
  /** Short human label, e.g. "Certificate: Kubernetes Administrator". */
  label: string;
  subjectType: string;
  detail?: string | undefined;
  verificationStatus: string;
  capturedAt: string;
}

export interface TwinProjectFact {
  id: string;
  title: string;
  summary?: string | undefined;
  verificationStatus: string;
  milestoneCount: number;
  completedMilestoneCount: number;
  technologies: string[];
  isArchived: boolean;
}

export interface TwinSkillFact {
  id: string;
  name: string;
  verificationStatus: string;
  proficiency: string | null;
}

export interface TwinEducationFact {
  id: string;
  /** Null since `education.institution` became nullable: a CV line can name a degree
   *  without naming a school, and the twin must be able to carry that honestly. */
  institution: string | null;
  degree: string | null;
  fieldOfStudy: string | null;
  verificationStatus: string;
}

export interface TwinExperienceFact {
  id: string;
  /** Nullable for the same reason as `TwinEducationFact.institution`. */
  organizationName: string | null;
  title: string;
  verificationStatus: string;
}

export interface TwinGoalFact {
  id: string;
  title: string;
  horizon: string;
}

/** Everything the builder reads. Assembled by the caller from allow-listed queries. */
export interface TwinContextInput {
  userId: string;
  displayName: string;
  headline: string | null;
  bio: string | null;
  locationRegion: string | null;
  profileCompletionPercent: number;
  evidence: readonly TwinEvidenceFact[];
  projects: readonly TwinProjectFact[];
  skills: readonly TwinSkillFact[];
  education: readonly TwinEducationFact[];
  experiences: readonly TwinExperienceFact[];
  goals: readonly TwinGoalFact[];
}

export interface TwinContext {
  /** The allow-listed snapshot handed to a prompt. */
  profile: {
    displayName: string;
    headline: string | null;
    bio: string | null;
    locationRegion: string | null;
    profileCompletionPercent: number;
  };
  counts: {
    evidence: number;
    verifiedEvidence: number;
    projects: number;
    archivedProjects: number;
    skills: number;
    verifiedSkills: number;
    education: number;
    experiences: number;
    goals: number;
  };
  evidence: TwinEvidenceFact[];
  projects: TwinProjectFact[];
  skills: TwinSkillFact[];
  education: TwinEducationFact[];
  experiences: TwinExperienceFact[];
  goals: TwinGoalFact[];
  /** Stable hash of everything above. Twin idempotence depends on this. */
  contextHash: string;
}

/** Trust statuses that count as "somebody other than the owner checked this". */
const THIRD_PARTY_STATUSES = new Set([
  'DOCUMENT_VERIFIED',
  'SOURCE_VERIFIED',
  'MENTOR_VERIFIED',
  'ORGANIZATION_VERIFIED',
]);

export function isVerified(status: string): boolean {
  return THIRD_PARTY_STATUSES.has(status);
}

/** Bound free text so one enormous bio cannot dominate the context or the hash. */
function truncate(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max);
}

/**
 * Sort by id.
 *
 * Ids are stable and unique, unlike insertion order or a text column two rows may share.
 */
function byId<T extends { id: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function byText<T extends Record<K, string>, K extends keyof T>(rows: readonly T[], key: K): T[] {
  return [...rows].sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0));
}

/**
 * JSON with deterministically ordered keys.
 *
 * `JSON.stringify` preserves insertion order, so two structurally identical contexts built
 * by different queries could hash differently — which would defeat idempotence in a way
 * that is invisible until the version history is full of duplicates.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export function buildTwinContext(input: TwinContextInput): TwinContext {
  const evidence = byId(input.evidence).map((fact) => ({
    id: fact.id,
    label: truncate(fact.label, 160) ?? 'Untitled evidence',
    subjectType: fact.subjectType,
    detail: truncate(fact.detail, 400) ?? undefined,
    verificationStatus: fact.verificationStatus,
    capturedAt: fact.capturedAt,
  }));

  const projects = byId(input.projects).map((project) => ({
    id: project.id,
    title: truncate(project.title, 160) ?? 'Untitled project',
    summary: truncate(project.summary, 400) ?? undefined,
    verificationStatus: project.verificationStatus,
    milestoneCount: project.milestoneCount,
    completedMilestoneCount: project.completedMilestoneCount,
    // Sorted so two projects with the same stack hash identically regardless of input order.
    technologies: [...project.technologies].sort(),
    isArchived: project.isArchived,
  }));

  const skills = byText(
    input.skills.map((skill) => ({
      id: skill.id,
      name: truncate(skill.name, 120) ?? 'Unnamed skill',
      verificationStatus: skill.verificationStatus,
      proficiency: skill.proficiency,
    })),
    'name',
  );

  const education = byText(
    input.education.map((record) => ({
      id: record.id,
      institution: truncate(record.institution, 160) ?? 'Unknown institution',
      degree: truncate(record.degree, 120),
      fieldOfStudy: truncate(record.fieldOfStudy, 160),
      verificationStatus: record.verificationStatus,
    })),
    'institution',
  );

  const experiences = byText(
    input.experiences.map((record) => ({
      id: record.id,
      organizationName: truncate(record.organizationName, 160) ?? 'Unknown organization',
      title: truncate(record.title, 160) ?? 'Unknown role',
      verificationStatus: record.verificationStatus,
    })),
    'organizationName',
  );

  const goals = byText(
    input.goals.map((goal) => ({
      id: goal.id,
      title: truncate(goal.title, 200) ?? 'Untitled goal',
      horizon: goal.horizon,
    })),
    'title',
  );

  const profile = {
    displayName: input.displayName,
    headline: truncate(input.headline, 240),
    bio: truncate(input.bio, 600),
    // Region only, never a precise location: a city-level pin is close to an address.
    locationRegion: truncate(input.locationRegion, 80),
    profileCompletionPercent: input.profileCompletionPercent,
  };

  const counts = {
    evidence: evidence.length,
    verifiedEvidence: evidence.filter((fact) => isVerified(fact.verificationStatus)).length,
    projects: projects.filter((project) => !project.isArchived).length,
    archivedProjects: projects.filter((project) => project.isArchived).length,
    skills: skills.length,
    verifiedSkills: skills.filter((skill) => isVerified(skill.verificationStatus)).length,
    education: education.length,
    experiences: experiences.length,
    goals: goals.length,
  };

  // The hash covers the facts, not the hash field itself. `userId` is included so two
  // people with byte-identical profiles still hash differently.
  const hashInput = { userId: input.userId, profile, counts, evidence, projects, skills, education, experiences, goals };

  return {
    profile,
    counts,
    evidence,
    projects,
    skills,
    education,
    experiences,
    goals,
    contextHash: createHash('sha256').update(stableStringify(hashInput)).digest('hex'),
  };
}

/**
 * Confidence derived from evidence volume and verification, never asserted.
 *
 * Returns `LOW` below the evidence floor regardless of anything else, because a confident
 * answer built on nothing is worse than no answer.
 */
export function deriveContextConfidence(context: TwinContext): 'LOW' | 'MEDIUM' | 'HIGH' {
  const verified = context.counts.verifiedEvidence;
  const total = context.counts.evidence;
  if (total === 0) return 'LOW';

  const verifiedRatio = verified / total;

  // Two independent requirements for HIGH, because each alone is insufficient: sheer
  // unchecked volume is not trust, and a single checked document is not a picture.
  if (verified >= 5 && verifiedRatio >= 0.5) return 'HIGH';

  // Anything else with evidence at all is worth something. Below this floor — no
  // evidence, or one or two unchecked links — the honest answer is LOW.
  if (verified >= 1 || total >= 3) return 'MEDIUM';
  return 'LOW';
}
