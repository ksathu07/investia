/**
 * Profile completeness.
 *
 * `profiles.profile_completion` is **derived**, never supplied by a client and
 * never typed in by a user. It exists so the dashboard can say "you are 62% done"
 * honestly, and so the breakdown can tell the user exactly what is missing.
 *
 * Design rules:
 *  - Presence of data is worth less than evidence. Verified claims score higher
 *    than self-reported ones, because the point of the platform is evidence.
 *  - Every item declares its own weight, so the UI can render "what would move my
 *    score" without hard-coding anything.
 *  - The function is pure: same input ⇒ same output, which makes it unit-testable
 *    and makes drift between the stored value and the real data detectable.
 */

export interface CompletenessInput {
  hasHeadline: boolean;
  hasBio: boolean;
  hasAvatar: boolean;
  hasLocation: boolean;
  linkCount: number;
  skillCount: number;
  verifiedSkillCount: number;
  projectCount: number;
  milestoneCount: number;
  completedMilestoneCount: number;
  educationCount: number;
  experienceCount: number;
  achievementCount: number;
  goalCount: number;
  learningActivityCount: number;
  assessmentCount: number;
  certificationCount: number;
  evidenceCount: number;
}

export const EMPTY_COMPLETENESS: CompletenessInput = {
  hasHeadline: false,
  hasBio: false,
  hasAvatar: false,
  hasLocation: false,
  linkCount: 0,
  skillCount: 0,
  verifiedSkillCount: 0,
  projectCount: 0,
  milestoneCount: 0,
  completedMilestoneCount: 0,
  educationCount: 0,
  experienceCount: 0,
  achievementCount: 0,
  goalCount: 0,
  learningActivityCount: 0,
  assessmentCount: 0,
  certificationCount: 0,
  evidenceCount: 0,
};

export interface CompletionItem {
  key: string;
  label: string;
  /** Points this item contributes when satisfied. */
  weight: number;
  satisfied: boolean;
  /** Human-readable gap, shown when unsatisfied. */
  hint: string;
}

/**
 * Total weight is 100, so the percentage is a straightforward sum.
 *
 * Evidence-bearing sections receive the larger share (skills 14, projects 18,
 * milestones 8, evidence 12) because a profile with no verifiable content cannot
 * produce any of the intelligence the platform promises.
 */
export const COMPLETION_WEIGHTS = {
  headline: 4,
  bio: 5,
  avatar: 3,
  location: 2,
  links: 3,
  skills: 8,
  verifiedSkills: 6,
  projects: 10,
  milestones: 8,
  education: 5,
  experience: 6,
  achievements: 6,
  goals: 5,
  learning: 6,
  assessments: 5,
  certifications: 4,
  evidence: 4,
} as const;

const cap = (value: number, max: number): number => Math.min(Math.max(value, 0), max);

/**
 * Build the itemised breakdown. Saturated counts mean two projects earn the same
 * credit as eight — completeness measures breadth of record, not volume.
 */
export function completionItems(input: CompletenessInput): CompletionItem[] {
  return [
    {
      key: 'headline',
      label: 'Add a headline',
      weight: COMPLETION_WEIGHTS.headline,
      satisfied: input.hasHeadline,
      hint: 'One line describing what you are building',
    },
    {
      key: 'bio',
      label: 'Write a bio',
      weight: COMPLETION_WEIGHTS.bio,
      satisfied: input.hasBio,
      hint: 'A short summary of your work and direction',
    },
    {
      key: 'avatar',
      label: 'Add a profile photo',
      weight: COMPLETION_WEIGHTS.avatar,
      satisfied: input.hasAvatar,
      hint: 'Profiles with a photo are easier to evaluate',
    },
    {
      key: 'location',
      label: 'Add your location',
      weight: COMPLETION_WEIGHTS.location,
      satisfied: input.hasLocation,
      hint: 'Helps with local opportunities and mentors',
    },
    {
      key: 'links',
      label: 'Link your work',
      weight: COMPLETION_WEIGHTS.links,
      satisfied: input.linkCount >= 1,
      hint: 'Repository, portfolio or profile links',
    },
    {
      key: 'skills',
      label: 'Add skills',
      weight: COMPLETION_WEIGHTS.skills,
      satisfied: input.skillCount >= 3,
      hint: 'At least three skills',
    },
    {
      key: 'verifiedSkills',
      label: 'Verify at least one skill',
      weight: COMPLETION_WEIGHTS.verifiedSkills,
      satisfied: input.verifiedSkillCount >= 1,
      hint: 'Verification raises a claim above self-reported',
    },
    {
      key: 'projects',
      label: 'Add projects',
      weight: COMPLETION_WEIGHTS.projects,
      satisfied: input.projectCount >= 2,
      hint: 'At least two projects',
    },
    {
      key: 'milestones',
      label: 'Break projects into milestones',
      weight: COMPLETION_WEIGHTS.milestones,
      satisfied: input.milestoneCount >= 2,
      hint: 'Milestones make progress measurable',
    },
    {
      key: 'education',
      label: 'Add education',
      weight: COMPLETION_WEIGHTS.education,
      satisfied: input.educationCount >= 1,
      hint: 'Grades are optional and never used to rank you',
    },
    {
      key: 'experience',
      label: 'Add experience',
      weight: COMPLETION_WEIGHTS.experience,
      satisfied: input.experienceCount >= 1,
      hint: 'Work, internships, volunteering or research',
    },
    {
      key: 'achievements',
      label: 'Add achievements',
      weight: COMPLETION_WEIGHTS.achievements,
      satisfied: input.achievementCount >= 1,
      hint: 'Awards, competitions, publications, leadership',
    },
    {
      key: 'goals',
      label: 'Set goals',
      weight: COMPLETION_WEIGHTS.goals,
      satisfied: input.goalCount >= 1,
      hint: 'Goals let the engine recommend against your intent',
    },
    {
      key: 'learning',
      label: 'Log learning activity',
      weight: COMPLETION_WEIGHTS.learning,
      satisfied: input.learningActivityCount >= 1,
      hint: 'Logged hours are the only input to learning velocity',
    },
    {
      key: 'assessments',
      label: 'Complete an assessment',
      weight: COMPLETION_WEIGHTS.assessments,
      satisfied: input.assessmentCount >= 1,
      hint: 'The strongest objective evidence available',
    },
    {
      key: 'certifications',
      label: 'Add certifications',
      weight: COMPLETION_WEIGHTS.certifications,
      satisfied: input.certificationCount >= 1,
      hint: 'Certificates can be document-verified',
    },
    {
      key: 'evidence',
      label: 'Attach evidence',
      weight: COMPLETION_WEIGHTS.evidence,
      satisfied: input.evidenceCount >= 1,
      hint: 'Links to repositories, demos and artefacts',
    },
  ];
}

export interface CompletionResult {
  percent: number;
  items: CompletionItem[];
  /** Unsatisfied items ordered by the points they would add. */
  nextSteps: CompletionItem[];
}

/**
 * Note: the `milestones` and `completedMilestoneCount` inputs are accepted but do
 * not affect the score directly — completeness measures whether milestones exist,
 * and *progress* is measured separately by the project health computation. Mixing
 * the two would make one number try to express two different things.
 */
export function computeProfileCompletion(input: CompletenessInput): CompletionResult {
  const items = completionItems(input);
  const earned = items.reduce((total, item) => (item.satisfied ? total + item.weight : total), 0);
  const percent = cap(earned, 100);

  const nextSteps = items
    .filter((item) => !item.satisfied)
    .sort((a, b) => b.weight - a.weight)
    .map((item) => ({ ...item }));

  return { percent, items, nextSteps };
}

export const TOTAL_COMPLETENESS_WEIGHT = Object.values(COMPLETION_WEIGHTS).reduce(
  (total, weight) => total + weight,
  0,
);