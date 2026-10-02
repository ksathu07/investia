import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Closed state machines live in Postgres enums: they are the single source of
 * truth for valid values and let the database reject illegal writes.
 * Open-ended classifications (audit actions, notification keys) are plain text
 * with an index, because they grow without schema migrations.
 */

/* -------------------------------------------------------------------------- */
/* Identity & access                                                          */
/* -------------------------------------------------------------------------- */

export const userStatusEnum = pgEnum('user_status', [
  'PENDING_VERIFICATION',
  'ACTIVE',
  'SUSPENDED',
  'DEACTIVATED',
  'BANNED',
]);

export const organizationTypeEnum = pgEnum('organization_type', [
  'COMPANY',
  'UNIVERSITY',
  'INCUBATOR',
  'NGO',
  'GOVERNMENT',
  'RESEARCH_INSTITUTE',
  'OTHER',
]);

export const organizationMemberRoleEnum = pgEnum('organization_member_role', [
  'OWNER',
  'ADMIN',
  'MEMBER',
  'VIEWER',
]);

/* -------------------------------------------------------------------------- */
/* Profile                                                                     */
/* -------------------------------------------------------------------------- */

/** Per-field privacy control. PRIVATE = only the owner sees it. */
export const visibilityEnum = pgEnum('visibility', ['PUBLIC', 'CONNECTIONS', 'PRIVATE']);

export const experienceTypeEnum = pgEnum('experience_type', [
  'WORK',
  'INTERNSHIP',
  'FREELANCE',
  'VOLUNTEER',
  'RESEARCH',
  'EDUCATION',
]);

export const goalHorizonEnum = pgEnum('goal_horizon', ['SHORT', 'MEDIUM', 'LONG']);

export const achievementTypeEnum = pgEnum('achievement_type', [
  'COMPETITION',
  'AWARD',
  'PUBLICATION',
  'PATENT',
  'LEADERSHIP',
  'VOLUNTEERING',
  'CERTIFICATE',
  'OTHER',
]);

export const skillCategoryEnum = pgEnum('skill_category', [
  'TECHNICAL',
  'SOFT',
  'DOMAIN',
  'LANGUAGE',
  'TOOL',
]);

/* -------------------------------------------------------------------------- */
/* Projects                                                                    */
/* -------------------------------------------------------------------------- */

export const projectStatusEnum = pgEnum('project_status', [
  'IDEA',
  'PLANNING',
  'IN_PROGRESS',
  'PAUSED',
  'COMPLETED',
  'ABANDONED',
]);

export const projectMilestoneStatusEnum = pgEnum('milestone_status', [
  'PLANNED',
  'IN_PROGRESS',
  'BLOCKED',
  'COMPLETE',
  'VERIFIED',
]);

export const projectMemberRoleEnum = pgEnum('project_member_role', [
  'OWNER',
  'MAINTAINER',
  'CONTRIBUTOR',
  'ADVISOR',
  'MENTOR',
]);

/* -------------------------------------------------------------------------- */
/* Learning                                                                    */
/* -------------------------------------------------------------------------- */

export const learningActivityTypeEnum = pgEnum('learning_activity_type', [
  'COURSE',
  'CERTIFICATION',
  'BOOK',
  'WORKSHOP',
  'PRACTICE',
  'ASSESSMENT',
  'MENTOR_SESSION',
  'PROJECT',
  'CONFERENCE',
  'TUTORIAL',
]);

export const assessmentTypeEnum = pgEnum('assessment_type', [
  'QUIZ',
  'CODE_TEST',
  'PROJECT_REVIEW',
  'PEER_REVIEW',
  'MENTOR_EVALUATION',
  'PLACEMENT',
]);

/* -------------------------------------------------------------------------- */
/* Trust & verification                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Trust ladder. Ordering matters: `verificationStatusRank()` in
 * `modules/verification/status.ts` derives it, and the UI colours by it.
 */
export const verificationStatusEnum = pgEnum('verification_status', [
  'UNVERIFIED',
  'SELF_REPORTED',
  'DOCUMENT_VERIFIED',
  'SOURCE_VERIFIED',
  'MENTOR_VERIFIED',
  'ORGANIZATION_VERIFIED',
  'REJECTED',
]);

export const verificationMethodEnum = pgEnum('verification_method', [
  'DOCUMENT',
  'EXTERNAL_SOURCE',
  'MENTOR',
  'ORGANIZATION',
  'ASSESSMENT',
  'ADMIN_REVIEW',
  'SELF_DECLARATION',
]);

export const verificationDecisionEnum = pgEnum('verification_decision', [
  'APPROVED',
  'REJECTED',
  'NEEDS_INFO',
  'REVOKED',
]);

/** Polymorphic subject anchors for the evidence store. */
export const evidenceSubjectTypeEnum = pgEnum('evidence_subject_type', [
  'USER_SKILL',
  'PROJECT',
  'MILESTONE',
  'EDUCATION',
  'EXPERIENCE',
  'CERTIFICATION',
  'ACHIEVEMENT',
  'ASSESSMENT',
  'LEARNING_ACTIVITY',
  'DOCUMENT',
  'GOAL',
]);

export const evidenceSourceTypeEnum = pgEnum('evidence_source_type', [
  'USER_INPUT',
  'DOCUMENT',
  'PROJECT_ARTIFACT',
  'ASSESSMENT',
  'MENTOR',
  'ORGANIZATION',
  'EXTERNAL_SOURCE',
  'SYSTEM',
  'IMPORT',
]);

export const reportTargetTypeEnum = pgEnum('report_target_type', [
  'USER',
  'PROJECT',
  'OPPORTUNITY',
  'SUPPORT_CAMPAIGN',
  'MESSAGE',
  'EVIDENCE',
  'MENTOR_PROFILE',
]);

export const reportStatusEnum = pgEnum('report_status', [
  'OPEN',
  'REVIEWING',
  'RESOLVED',
  'DISMISSED',
]);

/* -------------------------------------------------------------------------- */
/* AI                                                                          */
/* -------------------------------------------------------------------------- */

export const aiInsightKindEnum = pgEnum('ai_insight_kind', [
  'AI_TWIN_SUMMARY',
  'POTENTIAL_SUMMARY',
  'LEARNING_ADVICE',
  'CAREER_ADVICE',
  'PROJECT_INSIGHT',
  'NEXT_STEPS',
  'DOCUMENT_INSIGHT',
  'RISK_NOTE',
  'PROFILE_GAPS',
]);

export const aiRunStatusEnum = pgEnum('ai_run_status', [
  'SUCCESS',
  'FAILED',
  'TIMEOUT',
  'INVALID_OUTPUT',
  'UNGROUNDED',
  'DEGRADED',
  'SKIPPED',
]);

/**
 * Confidence is a 3-level ordinal, never a numeric probability.
 * A probability would imply predictive accuracy the system does not have.
 */
export const confidenceEnum = pgEnum('confidence', ['LOW', 'MEDIUM', 'HIGH']);

/** Multi-pattern talent recognition results (see Human Potential Engine §patterns). */
export const talentPatternEnum = pgEnum('talent_pattern', [
  'HIGH_EXECUTION_HIGH_VELOCITY',
  'DEEP_SPECIALIST',
  'DOMINANT_TECHNICAL',
  'LEADERSHIP_BUILDER',
  'RESILIENT_REBUILDER',
  'EMERGING_CROSS_DISCIPLINARY',
  'EARLY_STAGE_PROMISING',
  'STEADY_CONSISTENT',
  'INSUFFICIENT_EVIDENCE',
]);

export const potentialDimensionEnum = pgEnum('potential_dimension', [
  'technical_capability',
  'problem_solving',
  'project_execution',
  'consistency',
  'learning_velocity',
  'curiosity',
  'leadership',
  'communication',
  'adaptability',
  'project_complexity',
  'initiative',
  'collaboration',
  'improvement_over_time',
]);

/* -------------------------------------------------------------------------- */
/* Mentorship                                                                  */
/* -------------------------------------------------------------------------- */

export const mentorRequestStatusEnum = pgEnum('mentor_request_status', [
  'PENDING',
  'ACCEPTED',
  'DECLINED',
  'CANCELLED',
  'COMPLETED',
]);

export const mentorSessionStatusEnum = pgEnum('mentor_session_status', [
  'SCHEDULED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);

export const mentorAvailabilityEnum = pgEnum('mentor_availability', [
  'OPEN',
  'LIMITED',
  'UNAVAILABLE',
]);

/* -------------------------------------------------------------------------- */
/* Opportunities                                                               */
/* -------------------------------------------------------------------------- */

export const opportunityTypeEnum = pgEnum('opportunity_type', [
  'INTERNSHIP',
  'JOB',
  'COMPETITION',
  'GRANT',
  'MENTORSHIP',
  'ACCELERATOR',
  'RESEARCH',
  'COLLABORATION',
  'VOLUNTEERING',
]);

export const opportunityStatusEnum = pgEnum('opportunity_status', [
  'DRAFT',
  'OPEN',
  'CLOSED',
  'FILLED',
  'CANCELLED',
]);

/* -------------------------------------------------------------------------- */
/* Support / capital (abstract — never a security)                             */
/* -------------------------------------------------------------------------- */

/**
 * `FINANCIAL_INVESTMENT_DISABLED` exists as an explicit, named state so that
 * enabling regulated investment later is a deliberate, reviewed code+data change
 * rather than a silent drift. See docs/DEPLOYMENT.md §Compliance.
 */
export const supportKindEnum = pgEnum('support_kind', [
  'SPONSORSHIP',
  'GRANT',
  'MILESTONE_SUPPORT',
  'MENTORSHIP',
  'IN_KIND',
  'ADVISORY',
  'FINANCIAL_INVESTMENT_DISABLED',
]);

export const supportStateEnum = pgEnum('support_state', [
  'PENDING',
  'APPROVED',
  'RELEASED',
  'COMPLETED',
  'DISPUTED',
  'CANCELLED',
  'REFUNDED',
]);

export const supportMilestoneStatusEnum = pgEnum('support_milestone_status', [
  'PLANNED',
  'IN_PROGRESS',
  'BLOCKED',
  'COMPLETE',
  'VERIFIED',
]);

export const disputeStatusEnum = pgEnum('dispute_status', [
  'OPEN',
  'UNDER_REVIEW',
  'RESOLVED',
  'REJECTED',
]);

export const contributionTypeEnum = pgEnum('contribution_type', [
  'MONETARY',
  'IN_KIND',
  'ADVISORY',
]);

/* -------------------------------------------------------------------------- */
/* Communication                                                               */
/* -------------------------------------------------------------------------- */

export const notificationChannelEnum = pgEnum('notification_channel', ['IN_APP', 'EMAIL']);

export const messageThreadKindEnum = pgEnum('message_thread_kind', [
  'DIRECT',
  'MENTORSHIP',
  'SUPPORT',
  'PROJECT',
]);

/* -------------------------------------------------------------------------- */
/* Documents                                                                   */
/* -------------------------------------------------------------------------- */

export const documentKindEnum = pgEnum('document_kind', [
  'CV',
  'RESUME',
  'CERTIFICATE',
  'PROJECT_DOC',
  'RESEARCH_PAPER',
  'PORTFOLIO',
  'OTHER',
]);

export const documentStatusEnum = pgEnum('document_status', [
  'UPLOADED',
  'PARSING',
  'PARSED',
  'FAILED',
  'REJECTED',
]);

export const extractionStatusEnum = pgEnum('extraction_status', [
  'PENDING',
  'EXTRACTED',
  'REVIEWED',
  'APPLIED',
  'DISCARDED',
]);

/* -------------------------------------------------------------------------- */
/* Ops                                                                        */
/* -------------------------------------------------------------------------- */

export const jobTypeEnum = pgEnum('job_type', [
  'AI_TWIN_REBUILD',
  'POTENTIAL_RECOMPUTE',
  'DOCUMENT_EXTRACT',
  'NOTIFICATION_FANOUT',
  'MATCH_RECOMPUTE',
  'SEARCH_REINDEX',
]);

export const jobStatusEnum = pgEnum('job_status', [
  'PENDING',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'DEAD',
]);

/** Skill levels are 1..5; enforced by a check constraint. */
export const allEnums = {
  userStatusEnum,
  organizationTypeEnum,
  organizationMemberRoleEnum,
  visibilityEnum,
  experienceTypeEnum,
  goalHorizonEnum,
  achievementTypeEnum,
  skillCategoryEnum,
  projectStatusEnum,
  projectMilestoneStatusEnum,
  projectMemberRoleEnum,
  learningActivityTypeEnum,
  assessmentTypeEnum,
  verificationStatusEnum,
  verificationMethodEnum,
  verificationDecisionEnum,
  evidenceSubjectTypeEnum,
  evidenceSourceTypeEnum,
  reportTargetTypeEnum,
  reportStatusEnum,
  aiInsightKindEnum,
  aiRunStatusEnum,
  confidenceEnum,
  talentPatternEnum,
  potentialDimensionEnum,
  mentorRequestStatusEnum,
  mentorSessionStatusEnum,
  mentorAvailabilityEnum,
  opportunityTypeEnum,
  opportunityStatusEnum,
  supportKindEnum,
  supportStateEnum,
  supportMilestoneStatusEnum,
  disputeStatusEnum,
  contributionTypeEnum,
  notificationChannelEnum,
  messageThreadKindEnum,
  documentKindEnum,
  documentStatusEnum,
  extractionStatusEnum,
  jobTypeEnum,
  jobStatusEnum,
} as const;