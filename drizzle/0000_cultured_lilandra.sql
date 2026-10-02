CREATE TYPE "public"."achievement_type" AS ENUM('COMPETITION', 'AWARD', 'PUBLICATION', 'PATENT', 'LEADERSHIP', 'VOLUNTEERING', 'CERTIFICATE', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."ai_insight_kind" AS ENUM('AI_TWIN_SUMMARY', 'POTENTIAL_SUMMARY', 'LEARNING_ADVICE', 'CAREER_ADVICE', 'PROJECT_INSIGHT', 'NEXT_STEPS', 'DOCUMENT_INSIGHT', 'RISK_NOTE', 'PROFILE_GAPS');--> statement-breakpoint
CREATE TYPE "public"."ai_run_status" AS ENUM('SUCCESS', 'FAILED', 'TIMEOUT', 'INVALID_OUTPUT', 'UNGROUNDED', 'DEGRADED', 'SKIPPED');--> statement-breakpoint
CREATE TYPE "public"."assessment_type" AS ENUM('QUIZ', 'CODE_TEST', 'PROJECT_REVIEW', 'PEER_REVIEW', 'MENTOR_EVALUATION', 'PLACEMENT');--> statement-breakpoint
CREATE TYPE "public"."confidence" AS ENUM('LOW', 'MEDIUM', 'HIGH');--> statement-breakpoint
CREATE TYPE "public"."contribution_type" AS ENUM('MONETARY', 'IN_KIND', 'ADVISORY');--> statement-breakpoint
CREATE TYPE "public"."dispute_status" AS ENUM('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."document_kind" AS ENUM('CV', 'RESUME', 'CERTIFICATE', 'PROJECT_DOC', 'RESEARCH_PAPER', 'PORTFOLIO', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."document_status" AS ENUM('UPLOADED', 'PARSING', 'PARSED', 'FAILED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."evidence_source_type" AS ENUM('USER_INPUT', 'DOCUMENT', 'PROJECT_ARTIFACT', 'ASSESSMENT', 'MENTOR', 'ORGANIZATION', 'EXTERNAL_SOURCE', 'SYSTEM', 'IMPORT');--> statement-breakpoint
CREATE TYPE "public"."evidence_subject_type" AS ENUM('USER_SKILL', 'PROJECT', 'MILESTONE', 'EDUCATION', 'EXPERIENCE', 'CERTIFICATION', 'ACHIEVEMENT', 'ASSESSMENT', 'LEARNING_ACTIVITY', 'DOCUMENT', 'GOAL');--> statement-breakpoint
CREATE TYPE "public"."experience_type" AS ENUM('WORK', 'INTERNSHIP', 'FREELANCE', 'VOLUNTEER', 'RESEARCH', 'EDUCATION');--> statement-breakpoint
CREATE TYPE "public"."extraction_status" AS ENUM('PENDING', 'EXTRACTED', 'REVIEWED', 'APPLIED', 'DISCARDED');--> statement-breakpoint
CREATE TYPE "public"."goal_horizon" AS ENUM('SHORT', 'MEDIUM', 'LONG');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD');--> statement-breakpoint
CREATE TYPE "public"."job_type" AS ENUM('AI_TWIN_REBUILD', 'POTENTIAL_RECOMPUTE', 'DOCUMENT_EXTRACT', 'NOTIFICATION_FANOUT', 'MATCH_RECOMPUTE', 'SEARCH_REINDEX');--> statement-breakpoint
CREATE TYPE "public"."learning_activity_type" AS ENUM('COURSE', 'CERTIFICATION', 'BOOK', 'WORKSHOP', 'PRACTICE', 'ASSESSMENT', 'MENTOR_SESSION', 'PROJECT', 'CONFERENCE', 'TUTORIAL');--> statement-breakpoint
CREATE TYPE "public"."mentor_availability" AS ENUM('OPEN', 'LIMITED', 'UNAVAILABLE');--> statement-breakpoint
CREATE TYPE "public"."mentor_request_status" AS ENUM('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'COMPLETED');--> statement-breakpoint
CREATE TYPE "public"."mentor_session_status" AS ENUM('SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW');--> statement-breakpoint
CREATE TYPE "public"."message_thread_kind" AS ENUM('DIRECT', 'MENTORSHIP', 'SUPPORT', 'PROJECT');--> statement-breakpoint
CREATE TYPE "public"."notification_channel" AS ENUM('IN_APP', 'EMAIL');--> statement-breakpoint
CREATE TYPE "public"."opportunity_status" AS ENUM('DRAFT', 'OPEN', 'CLOSED', 'FILLED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."opportunity_type" AS ENUM('INTERNSHIP', 'JOB', 'COMPETITION', 'GRANT', 'MENTORSHIP', 'ACCELERATOR', 'RESEARCH', 'COLLABORATION', 'VOLUNTEERING');--> statement-breakpoint
CREATE TYPE "public"."organization_member_role" AS ENUM('OWNER', 'ADMIN', 'MEMBER', 'VIEWER');--> statement-breakpoint
CREATE TYPE "public"."organization_type" AS ENUM('COMPANY', 'UNIVERSITY', 'INCUBATOR', 'NGO', 'GOVERNMENT', 'RESEARCH_INSTITUTE', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."potential_dimension" AS ENUM('technical_capability', 'problem_solving', 'project_execution', 'consistency', 'learning_velocity', 'curiosity', 'leadership', 'communication', 'adaptability', 'project_complexity', 'initiative', 'collaboration', 'improvement_over_time');--> statement-breakpoint
CREATE TYPE "public"."project_member_role" AS ENUM('OWNER', 'MAINTAINER', 'CONTRIBUTOR', 'ADVISOR', 'MENTOR');--> statement-breakpoint
CREATE TYPE "public"."milestone_status" AS ENUM('PLANNED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETE', 'VERIFIED');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('IDEA', 'PLANNING', 'IN_PROGRESS', 'PAUSED', 'COMPLETED', 'ABANDONED');--> statement-breakpoint
CREATE TYPE "public"."report_status" AS ENUM('OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED');--> statement-breakpoint
CREATE TYPE "public"."report_target_type" AS ENUM('USER', 'PROJECT', 'OPPORTUNITY', 'SUPPORT_CAMPAIGN', 'MESSAGE', 'EVIDENCE', 'MENTOR_PROFILE');--> statement-breakpoint
CREATE TYPE "public"."skill_category" AS ENUM('TECHNICAL', 'SOFT', 'DOMAIN', 'LANGUAGE', 'TOOL');--> statement-breakpoint
CREATE TYPE "public"."support_kind" AS ENUM('SPONSORSHIP', 'GRANT', 'MILESTONE_SUPPORT', 'MENTORSHIP', 'IN_KIND', 'ADVISORY', 'FINANCIAL_INVESTMENT_DISABLED');--> statement-breakpoint
CREATE TYPE "public"."support_milestone_status" AS ENUM('PLANNED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETE', 'VERIFIED');--> statement-breakpoint
CREATE TYPE "public"."support_state" AS ENUM('PENDING', 'APPROVED', 'RELEASED', 'COMPLETED', 'DISPUTED', 'CANCELLED', 'REFUNDED');--> statement-breakpoint
CREATE TYPE "public"."talent_pattern" AS ENUM('HIGH_EXECUTION_HIGH_VELOCITY', 'DEEP_SPECIALIST', 'DOMINANT_TECHNICAL', 'LEADERSHIP_BUILDER', 'RESILIENT_REBUILDER', 'EMERGING_CROSS_DISCIPLINARY', 'EARLY_STAGE_PROMISING', 'STEADY_CONSISTENT', 'INSUFFICIENT_EVIDENCE');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED', 'BANNED');--> statement-breakpoint
CREATE TYPE "public"."verification_decision" AS ENUM('APPROVED', 'REJECTED', 'NEEDS_INFO', 'REVOKED');--> statement-breakpoint
CREATE TYPE "public"."verification_method" AS ENUM('DOCUMENT', 'EXTERNAL_SOURCE', 'MENTOR', 'ORGANIZATION', 'ASSESSMENT', 'ADMIN_REVIEW', 'SELF_DECLARATION');--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('UNVERIFIED', 'SELF_REPORTED', 'DOCUMENT_VERIFIED', 'SOURCE_VERIFIED', 'MENTOR_VERIFIED', 'ORGANIZATION_VERIFIED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."visibility" AS ENUM('PUBLIC', 'CONNECTIONS', 'PRIVATE');--> statement-breakpoint
CREATE TABLE "email_verification_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"purpose" varchar(32) DEFAULT 'VERIFY_EMAIL' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_members" (
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"member_role" "organization_member_role" DEFAULT 'MEMBER' NOT NULL,
	"title" varchar(120),
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_members_organization_id_user_id_pk" PRIMARY KEY("organization_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(160) NOT NULL,
	"slug" varchar(80) NOT NULL,
	"type" "organization_type" DEFAULT 'COMPANY' NOT NULL,
	"description" text,
	"website_url" text,
	"logo_url" text,
	"location" varchar(160),
	"verified_email_domains" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profile_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"label" varchar(64) NOT NULL,
	"url" text NOT NULL,
	"kind" varchar(32) DEFAULT 'OTHER' NOT NULL,
	"visibility" "visibility" DEFAULT 'PUBLIC' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profile_privacy" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"section" varchar(48) NOT NULL,
	"visibility" "visibility" DEFAULT 'PUBLIC' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"headline" varchar(160),
	"bio" text,
	"avatar_url" text,
	"cover_url" text,
	"location" varchar(160),
	"timezone" varchar(64),
	"current_focus" text,
	"interests" text[] DEFAULT '{}'::text[] NOT NULL,
	"languages" text[] DEFAULT '{}'::text[] NOT NULL,
	"profile_completion" integer DEFAULT 0 NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profiles_completion_range" CHECK ("profiles"."profile_completion" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "role_capabilities" (
	"role_id" uuid NOT NULL,
	"capability" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_capabilities_role_id_capability_pk" PRIMARY KEY("role_id","capability")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(32) NOT NULL,
	"label" varchar(64) NOT NULL,
	"description" text,
	"is_superuser" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" varchar(64),
	"ip" varchar(64),
	"user_agent" text,
	"rotated_from" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"granted_by" uuid,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_roles_user_id_role_id_pk" PRIMARY KEY("user_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(320) NOT NULL,
	"email_normalized" varchar(320) NOT NULL,
	"password_hash" text,
	"password_version" integer DEFAULT 1 NOT NULL,
	"email_verified_at" timestamp with time zone,
	"status" "user_status" DEFAULT 'PENDING_VERIFICATION' NOT NULL,
	"display_name" varchar(120) NOT NULL,
	"handle" varchar(40) NOT NULL,
	"failed_login_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"suspended_at" timestamp with time zone,
	"suspension_reason" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_handle_format" CHECK ("users"."handle" ~ '^[a-z0-9][a-z0-9_-]{2,39}$')
);
--> statement-breakpoint
CREATE TABLE "document_extractions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"status" "extraction_status" DEFAULT 'PENDING' NOT NULL,
	"raw_text" text,
	"language" varchar(16),
	"page_count" integer,
	"extracted_entities" jsonb,
	"fields_accepted" integer DEFAULT 0 NOT NULL,
	"fields_rejected" integer DEFAULT 0 NOT NULL,
	"applied_at" timestamp with time zone,
	"applied_by" uuid,
	"parser_version" varchar(32),
	"error_message" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"document_kind" "document_kind" DEFAULT 'OTHER' NOT NULL,
	"status" "document_status" DEFAULT 'UPLOADED' NOT NULL,
	"original_filename" varchar(255) NOT NULL,
	"storage_key" varchar(400) NOT NULL,
	"mime_type" varchar(160) NOT NULL,
	"size_bytes" integer NOT NULL,
	"checksum" varchar(64) NOT NULL,
	"detected_mime_type" varchar(160),
	"page_count" integer,
	"target_section" varchar(48),
	"scan_status" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"failure_reason" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_size_positive" CHECK ("documents"."size_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "achievements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"achievement_type" "achievement_type" NOT NULL,
	"title" varchar(200) NOT NULL,
	"issuer" varchar(200),
	"achieved_on" date,
	"description" text,
	"percentile" integer,
	"document_id" uuid,
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "achievements_percentile_range" CHECK ("achievements"."percentile" is null or "achievements"."percentile" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"assessment_type" "assessment_type" NOT NULL,
	"title" varchar(200) NOT NULL,
	"skill_slug" varchar(80),
	"score" integer,
	"max_score" integer,
	"passed" boolean,
	"administered_by" uuid,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notes" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessments_score_range" CHECK ("assessments"."score" is null or "assessments"."score" between 0 and 100),
	CONSTRAINT "assessments_max_score_positive" CHECK ("assessments"."max_score" is null or "assessments"."max_score" > 0)
);
--> statement-breakpoint
CREATE TABLE "certifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"issuer" varchar(200) NOT NULL,
	"issued_on" date,
	"expires_on" date,
	"credential_id" varchar(120),
	"credential_url" text,
	"skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"document_id" uuid,
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "certifications_date_order" CHECK ("certifications"."expires_on" is null or "certifications"."issued_on" is null or "certifications"."expires_on" >= "certifications"."issued_on")
);
--> statement-breakpoint
CREATE TABLE "education" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"institution" varchar(200) NOT NULL,
	"degree" varchar(120),
	"field_of_study" varchar(160),
	"start_date" date,
	"end_date" date,
	"grade_value" integer,
	"grade_scale" integer,
	"description" text,
	"document_id" uuid,
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "education_grade_pair" CHECK (("education"."grade_value" is null and "education"."grade_scale" is null) or ("education"."grade_value" is not null and "education"."grade_scale" is not null and "education"."grade_scale" > 0)),
	CONSTRAINT "education_grade_value_positive" CHECK ("education"."grade_value" is null or "education"."grade_value" >= 0),
	CONSTRAINT "education_date_order" CHECK ("education"."end_date" is null or "education"."start_date" is null or "education"."end_date" >= "education"."start_date")
);
--> statement-breakpoint
CREATE TABLE "experiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"organization_name" varchar(200) NOT NULL,
	"title" varchar(160) NOT NULL,
	"experience_type" "experience_type" DEFAULT 'WORK' NOT NULL,
	"location" varchar(160),
	"start_date" date,
	"end_date" date,
	"is_current" boolean DEFAULT false NOT NULL,
	"description" text,
	"responsibilities" text,
	"document_id" uuid,
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "experiences_date_order" CHECK ("experiences"."end_date" is null or "experiences"."start_date" is null or "experiences"."end_date" >= "experiences"."start_date"),
	CONSTRAINT "experiences_current_no_end" CHECK ("experiences"."is_current" = false or "experiences"."end_date" is null)
);
--> statement-breakpoint
CREATE TABLE "goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"horizon" "goal_horizon" NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"target_skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"target_date" date,
	"progress_percent" integer DEFAULT 0 NOT NULL,
	"status" varchar(24) DEFAULT 'ACTIVE' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goals_progress_range" CHECK ("goals"."progress_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "learning_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"activity_type" "learning_activity_type" NOT NULL,
	"title" varchar(240) NOT NULL,
	"provider" varchar(160),
	"url" text,
	"skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"started_on" date,
	"completed_on" date,
	"hours_logged" integer DEFAULT 0 NOT NULL,
	"progress_percent" integer DEFAULT 0 NOT NULL,
	"completed" boolean DEFAULT false NOT NULL,
	"document_id" uuid,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_hours_non_negative" CHECK ("learning_activities"."hours_logged" >= 0),
	CONSTRAINT "learning_hours_upper_bound" CHECK ("learning_activities"."hours_logged" <= 20000),
	CONSTRAINT "learning_progress_range" CHECK ("learning_activities"."progress_percent" between 0 and 100),
	CONSTRAINT "learning_date_order" CHECK ("learning_activities"."completed_on" is null or "learning_activities"."started_on" is null or "learning_activities"."completed_on" >= "learning_activities"."started_on")
);
--> statement-breakpoint
CREATE TABLE "project_skills" (
	"project_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"proficiency_claim" varchar(32) DEFAULT 'USED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_skills_project_id_skill_id_pk" PRIMARY KEY("project_id","skill_id")
);
--> statement-breakpoint
CREATE TABLE "skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(80) NOT NULL,
	"name" varchar(120) NOT NULL,
	"category" "skill_category" DEFAULT 'TECHNICAL' NOT NULL,
	"description" text,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"related_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"domain" varchar(80),
	"usage_count" integer DEFAULT 0 NOT NULL,
	"is_approved" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skills_slug_format" CHECK ("skills"."slug" ~ '^[a-z0-9][a-z0-9+#._-]{0,79}$')
);
--> statement-breakpoint
CREATE TABLE "user_skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"years_experience" integer DEFAULT 0 NOT NULL,
	"context" varchar(32) DEFAULT 'LEARNING' NOT NULL,
	"note" text,
	"is_featured" boolean DEFAULT false NOT NULL,
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"evidence_project_count" integer DEFAULT 0 NOT NULL,
	"evidence_assessment_count" integer DEFAULT 0 NOT NULL,
	"evidence_certification_count" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_skills_level_range" CHECK ("user_skills"."level" between 1 and 5),
	CONSTRAINT "user_skills_years_range" CHECK ("user_skills"."years_experience" between 0 and 80),
	CONSTRAINT "user_skills_evidence_non_negative" CHECK ("user_skills"."evidence_project_count" >= 0 and "user_skills"."evidence_assessment_count" >= 0 and "user_skills"."evidence_certification_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "project_members" (
	"project_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"member_role" "project_member_role" DEFAULT 'CONTRIBUTOR' NOT NULL,
	"title" varchar(160),
	"contribution_percent" integer,
	"joined_on" date,
	"left_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_members_project_id_user_id_pk" PRIMARY KEY("project_id","user_id"),
	CONSTRAINT "project_members_contribution_range" CHECK ("project_members"."contribution_percent" is null or "project_members"."contribution_percent" between 0 and 100),
	CONSTRAINT "project_members_date_order" CHECK ("project_members"."left_on" is null or "project_members"."joined_on" is null or "project_members"."left_on" >= "project_members"."joined_on")
);
--> statement-breakpoint
CREATE TABLE "project_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"metric_key" varchar(64) NOT NULL,
	"metric_value" numeric(20, 4) NOT NULL,
	"unit" varchar(24),
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" varchar(48) DEFAULT 'MANUAL' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_milestones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"status" "milestone_status" DEFAULT 'PLANNED' NOT NULL,
	"order_index" integer DEFAULT 0 NOT NULL,
	"progress_percent" integer DEFAULT 0 NOT NULL,
	"due_on" date,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"verified_by" uuid,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_milestones_progress_range" CHECK ("project_milestones"."progress_percent" between 0 and 100),
	CONSTRAINT "project_milestones_complete_has_date" CHECK ("project_milestones"."status" not in ('COMPLETE','VERIFIED') or "project_milestones"."completed_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "project_tags" (
	"project_id" uuid NOT NULL,
	"tag" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_tags_project_id_tag_pk" PRIMARY KEY("project_id","tag")
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"slug" varchar(160) NOT NULL,
	"summary" text,
	"problem" text,
	"target_users" text,
	"solution" text,
	"architecture" text,
	"impact" text,
	"status" "project_status" DEFAULT 'IDEA' NOT NULL,
	"domain" varchar(80),
	"repository_url" text,
	"demo_url" text,
	"documentation_url" text,
	"technologies" text[] DEFAULT '{}'::text[] NOT NULL,
	"started_on" date,
	"target_completion_on" date,
	"completed_on" date,
	"complexity_level" integer DEFAULT 1 NOT NULL,
	"user_count_at_scale" integer DEFAULT 0 NOT NULL,
	"milestone_progress_percent" integer DEFAULT 0 NOT NULL,
	"health_score" integer DEFAULT 0 NOT NULL,
	"last_activity_at" timestamp with time zone,
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"is_public" boolean DEFAULT true NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_complexity_range" CHECK ("projects"."complexity_level" between 1 and 5),
	CONSTRAINT "projects_milestone_progress_range" CHECK ("projects"."milestone_progress_percent" between 0 and 100),
	CONSTRAINT "projects_health_range" CHECK ("projects"."health_score" between 0 and 100),
	CONSTRAINT "projects_user_count_non_negative" CHECK ("projects"."user_count_at_scale" >= 0),
	CONSTRAINT "projects_completed_requires_date" CHECK ("projects"."status" <> 'COMPLETED' or "projects"."completed_on" is not null)
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_type" "evidence_subject_type" NOT NULL,
	"subject_id" uuid NOT NULL,
	"source_type" "evidence_source_type" DEFAULT 'USER_INPUT' NOT NULL,
	"source_ref" text,
	"artifact_url" text,
	"document_id" uuid,
	"title" varchar(200) NOT NULL,
	"detail" text,
	"excerpt" text,
	"metric_key" varchar(64),
	"metric_value" varchar(64),
	"strength" integer,
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "evidence_strength_range" CHECK ("evidence"."strength" is null or "evidence"."strength" between 0 and 100),
	CONSTRAINT "evidence_expiry_after_capture" CHECK ("evidence"."expires_at" is null or "evidence"."expires_at" > "evidence"."captured_at")
);
--> statement-breakpoint
CREATE TABLE "moderation_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_id" uuid NOT NULL,
	"target_user_id" uuid NOT NULL,
	"action" varchar(48) NOT NULL,
	"reason" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reporter_id" uuid NOT NULL,
	"target_type" "report_target_type" NOT NULL,
	"target_id" uuid NOT NULL,
	"reason" varchar(64) NOT NULL,
	"description" text NOT NULL,
	"status" "report_status" DEFAULT 'OPEN' NOT NULL,
	"assigned_to" uuid,
	"resolution" text,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reports_resolved_requires_resolution" CHECK ("reports"."status" not in ('RESOLVED','DISMISSED') or "reports"."resolved_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "verification_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"evidence_id" uuid NOT NULL,
	"method" "verification_method" NOT NULL,
	"decision" "verification_decision" NOT NULL,
	"resulting_status" "verification_status" NOT NULL,
	"reviewer_id" uuid,
	"reviewer_organization_id" uuid,
	"notes" text,
	"reference" text,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_insights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"twin_id" uuid,
	"insight_kind" "ai_insight_kind" NOT NULL,
	"dimension" "potential_dimension",
	"claim" text NOT NULL,
	"score" integer,
	"confidence" "confidence" DEFAULT 'LOW' NOT NULL,
	"evidence_refs" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"uncertainty" text NOT NULL,
	"explanation" text NOT NULL,
	"limitations" text[] DEFAULT '{}'::text[] NOT NULL,
	"next_actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"grounding" jsonb,
	"provider" varchar(32),
	"model" varchar(64),
	"prompt_version" varchar(24),
	"is_advisory" boolean DEFAULT true NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_insights_score_range" CHECK ("ai_insights"."score" is null or "ai_insights"."score" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "ai_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"request_id" varchar(64),
	"provider" varchar(32) NOT NULL,
	"model" varchar(64) NOT NULL,
	"prompt_key" varchar(64) NOT NULL,
	"prompt_version" varchar(24) NOT NULL,
	"status" "ai_run_status" NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6),
	"attempts" integer DEFAULT 1 NOT NULL,
	"error_code" varchar(64),
	"error_message" text,
	"refs_proposed" integer DEFAULT 0 NOT NULL,
	"refs_resolved" integer DEFAULT 0 NOT NULL,
	"claims_rejected" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_twins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"context_hash" varchar(64) NOT NULL,
	"headline" varchar(240),
	"summary" text,
	"structured_state" jsonb NOT NULL,
	"evidence_count" integer DEFAULT 0 NOT NULL,
	"verified_evidence_count" integer DEFAULT 0 NOT NULL,
	"data_completeness" integer DEFAULT 0 NOT NULL,
	"confidence" "confidence" DEFAULT 'LOW' NOT NULL,
	"provider" varchar(32),
	"model" varchar(64),
	"degraded" boolean DEFAULT false NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"superseded_at" timestamp with time zone,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_twins_version_positive" CHECK ("ai_twins"."version" > 0),
	CONSTRAINT "ai_twins_completeness_range" CHECK ("ai_twins"."data_completeness" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "potential_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"twin_id" uuid,
	"engine_version" varchar(24) NOT NULL,
	"evidence_snapshot_hash" varchar(64) NOT NULL,
	"overall_confidence" "confidence" DEFAULT 'LOW' NOT NULL,
	"data_completeness" integer DEFAULT 0 NOT NULL,
	"patterns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trajectory" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"strengths" text[] DEFAULT '{}'::text[] NOT NULL,
	"development_gaps" text[] DEFAULT '{}'::text[] NOT NULL,
	"recommended_next_actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_advisory" boolean DEFAULT true NOT NULL,
	"provider" varchar(32),
	"model" varchar(64),
	"degraded" boolean DEFAULT false NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "potential_assessments_completeness_range" CHECK ("potential_assessments"."data_completeness" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "potential_dimension_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assessment_id" uuid NOT NULL,
	"dimension" "potential_dimension" NOT NULL,
	"score" integer NOT NULL,
	"confidence" "confidence" DEFAULT 'LOW' NOT NULL,
	"evidence_count" integer DEFAULT 0 NOT NULL,
	"formula" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reasoning" text NOT NULL,
	"limitations" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "potential_dimension_score_range" CHECK ("potential_dimension_scores"."score" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "mentor_expertise" (
	"mentor_profile_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"proficiency" integer DEFAULT 4 NOT NULL,
	"years_experience" integer DEFAULT 0 NOT NULL,
	"can_mentor" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mentor_expertise_mentor_profile_id_skill_id_pk" PRIMARY KEY("mentor_profile_id","skill_id"),
	CONSTRAINT "mentor_expertise_proficiency_range" CHECK ("mentor_expertise"."proficiency" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "mentor_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"mentor_profile_id" uuid NOT NULL,
	"mentee_id" uuid NOT NULL,
	"rating" integer,
	"strengths" text,
	"improvement_areas" text,
	"dimension_ratings" text[] DEFAULT '{}'::text[] NOT NULL,
	"dimension_scores" text[] DEFAULT '{}'::text[] NOT NULL,
	"project_id" uuid,
	"skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mentor_feedback_rating_range" CHECK ("mentor_feedback"."rating" is null or "mentor_feedback"."rating" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "mentor_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"headline" varchar(200),
	"bio" text,
	"availability" "mentor_availability" DEFAULT 'OPEN' NOT NULL,
	"years_experience" integer DEFAULT 0 NOT NULL,
	"max_mentees" integer DEFAULT 3 NOT NULL,
	"active_mentee_count" integer DEFAULT 0 NOT NULL,
	"completed_session_count" integer DEFAULT 0 NOT NULL,
	"average_rating" numeric(3, 2),
	"rating_count" integer DEFAULT 0 NOT NULL,
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mentor_profiles_max_mentees_positive" CHECK ("mentor_profiles"."max_mentees" > 0),
	CONSTRAINT "mentor_profiles_rating_range" CHECK ("mentor_profiles"."average_rating" is null or "mentor_profiles"."average_rating" between 0 and 5)
);
--> statement-breakpoint
CREATE TABLE "mentor_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mentor_profile_id" uuid NOT NULL,
	"mentee_id" uuid NOT NULL,
	"message" text NOT NULL,
	"goal_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"focus_skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"project_id" uuid,
	"status" "mentor_request_status" DEFAULT 'PENDING' NOT NULL,
	"response_message" text,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mentor_requests_no_self_mentorship" CHECK ("mentor_requests"."mentor_profile_id" <> "mentor_requests"."mentee_id"),
	CONSTRAINT "mentor_requests_responded_has_date" CHECK ("mentor_requests"."status" = 'PENDING' or "mentor_requests"."responded_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "mentor_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid,
	"mentor_profile_id" uuid NOT NULL,
	"mentee_id" uuid NOT NULL,
	"scheduled_start" timestamp with time zone NOT NULL,
	"scheduled_end" timestamp with time zone NOT NULL,
	"status" "mentor_session_status" DEFAULT 'SCHEDULED' NOT NULL,
	"agenda" text,
	"meeting_reference" varchar(255),
	"duration_minutes" integer DEFAULT 60 NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mentor_sessions_time_order" CHECK ("mentor_sessions"."scheduled_end" > "mentor_sessions"."scheduled_start"),
	CONSTRAINT "mentor_sessions_duration_positive" CHECK ("mentor_sessions"."duration_minutes" > 0 and "mentor_sessions"."duration_minutes" <= 600)
);
--> statement-breakpoint
CREATE TABLE "opportunities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"posted_by" uuid NOT NULL,
	"organization_id" uuid,
	"title" varchar(200) NOT NULL,
	"opportunity_type" "opportunity_type" NOT NULL,
	"status" "opportunity_status" DEFAULT 'DRAFT' NOT NULL,
	"summary" text,
	"description" text NOT NULL,
	"responsibilities" text,
	"location" varchar(160),
	"is_remote" boolean DEFAULT false NOT NULL,
	"award_amount" integer,
	"award_currency" varchar(3),
	"award_note" text,
	"required_skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"preferred_skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"required_domains" text[] DEFAULT '{}'::text[] NOT NULL,
	"min_verification_level" "verification_status" DEFAULT 'UNVERIFIED' NOT NULL,
	"application_url" text,
	"application_deadline" timestamp with time zone,
	"starts_on" timestamp with time zone,
	"ends_on" timestamp with time zone,
	"openings_count" integer DEFAULT 1 NOT NULL,
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"is_featured" boolean DEFAULT false NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunities_openings_positive" CHECK ("opportunities"."openings_count" > 0),
	CONSTRAINT "opportunities_award_non_negative" CHECK ("opportunities"."award_amount" is null or "opportunities"."award_amount" >= 0),
	CONSTRAINT "opportunities_date_order" CHECK ("opportunities"."ends_on" is null or "opportunities"."starts_on" is null or "opportunities"."ends_on" >= "opportunities"."starts_on")
);
--> statement-breakpoint
CREATE TABLE "opportunity_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"score" integer NOT NULL,
	"confidence" "confidence" DEFAULT 'LOW' NOT NULL,
	"match_reasons" text[] DEFAULT '{}'::text[] NOT NULL,
	"matched_skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"evidence_refs" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"missing_skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"limitations" text[] DEFAULT '{}'::text[] NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"engine_version" varchar(24) DEFAULT 'v1' NOT NULL,
	CONSTRAINT "opportunity_matches_score_range" CHECK ("opportunity_matches"."score" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "talent_index" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"headline" varchar(200),
	"location" varchar(160),
	"skill_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"domains" text[] DEFAULT '{}'::text[] NOT NULL,
	"verified_skill_count" integer DEFAULT 0 NOT NULL,
	"total_skill_count" integer DEFAULT 0 NOT NULL,
	"evidence_count" integer DEFAULT 0 NOT NULL,
	"verified_evidence_count" integer DEFAULT 0 NOT NULL,
	"completed_project_count" integer DEFAULT 0 NOT NULL,
	"total_project_count" integer DEFAULT 0 NOT NULL,
	"project_progress_percent" integer DEFAULT 0 NOT NULL,
	"learning_hours" integer DEFAULT 0 NOT NULL,
	"mentor_endorsement_count" integer DEFAULT 0 NOT NULL,
	"profile_completion" integer DEFAULT 0 NOT NULL,
	"evidence_strength" integer DEFAULT 0 NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"search_document" text,
	"extra" jsonb,
	CONSTRAINT "talent_index_evidence_strength_range" CHECK ("talent_index"."evidence_strength" between 0 and 100),
	CONSTRAINT "talent_index_completion_range" CHECK ("talent_index"."profile_completion" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "support_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"organization_id" uuid,
	"project_id" uuid,
	"title" varchar(200) NOT NULL,
	"description" text NOT NULL,
	"narrative" text,
	"support_kind" "support_kind" NOT NULL,
	"target_amount" numeric(18, 2),
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"raised_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"contributor_count" integer DEFAULT 0 NOT NULL,
	"state" "support_state" DEFAULT 'PENDING' NOT NULL,
	"status_message" text,
	"payment_provider" varchar(32),
	"payment_provider_account_id" varchar(128),
	"verification_status" "verification_status" DEFAULT 'SELF_REPORTED' NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL,
	"risk_disclosure_version" varchar(16),
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_campaigns_target_non_negative" CHECK ("support_campaigns"."target_amount" is null or "support_campaigns"."target_amount" >= 0),
	CONSTRAINT "support_campaigns_raised_non_negative" CHECK ("support_campaigns"."raised_amount" >= 0),
	CONSTRAINT "support_campaigns_currency_format" CHECK ("support_campaigns"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "support_campaigns_no_investment_kind" CHECK ("support_campaigns"."support_kind" <> 'FINANCIAL_INVESTMENT_DISABLED' or "support_campaigns"."payment_provider" is null)
);
--> statement-breakpoint
CREATE TABLE "support_contributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"contributor_id" uuid NOT NULL,
	"milestone_id" uuid,
	"contribution_type" "contribution_type" DEFAULT 'MONETARY' NOT NULL,
	"amount" numeric(18, 2),
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"in_kind_description" text,
	"in_kind_hours" numeric(8, 2),
	"state" "support_state" DEFAULT 'PENDING' NOT NULL,
	"payment_provider" varchar(32),
	"provider_ref" varchar(160),
	"idempotency_key" varchar(80),
	"message" text,
	"is_anonymous" boolean DEFAULT false NOT NULL,
	"approved_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_contributions_amount_non_negative" CHECK ("support_contributions"."amount" is null or "support_contributions"."amount" >= 0),
	CONSTRAINT "support_contributions_monetary_requires_amount" CHECK ("support_contributions"."contribution_type" <> 'MONETARY' or "support_contributions"."amount" is not null),
	CONSTRAINT "support_contributions_non_monetary_requires_description" CHECK ("support_contributions"."contribution_type" = 'MONETARY' or "support_contributions"."in_kind_description" is not null),
	CONSTRAINT "support_contributions_currency_format" CHECK ("support_contributions"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "support_disputes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contribution_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"raised_by" uuid NOT NULL,
	"reason" varchar(64) NOT NULL,
	"description" text NOT NULL,
	"status" "dispute_status" DEFAULT 'OPEN' NOT NULL,
	"resolution" text,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_disputes_resolved_has_resolution" CHECK ("support_disputes"."status" not in ('RESOLVED','REJECTED') or "support_disputes"."resolution" is not null)
);
--> statement-breakpoint
CREATE TABLE "support_milestones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"status" "support_milestone_status" DEFAULT 'PLANNED' NOT NULL,
	"order_index" integer DEFAULT 0 NOT NULL,
	"release_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"target_amount" numeric(18, 2),
	"released_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"required_project_milestone_id" uuid,
	"required_evidence_id" uuid,
	"target_date" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"verified_by" uuid,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_milestones_release_range" CHECK ("support_milestones"."release_percent" between 0 and 100),
	CONSTRAINT "support_milestones_released_non_negative" CHECK ("support_milestones"."released_amount" >= 0),
	CONSTRAINT "support_milestones_complete_has_date" CHECK ("support_milestones"."status" not in ('COMPLETE','VERIFIED') or "support_milestones"."completed_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "support_state_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contribution_id" uuid NOT NULL,
	"from_state" "support_state",
	"to_state" "support_state" NOT NULL,
	"changed_by" uuid,
	"reason" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" varchar(64),
	"actor_id" uuid,
	"actor_role" varchar(32),
	"action" varchar(64) NOT NULL,
	"target_type" varchar(48),
	"target_id" uuid,
	"outcome" varchar(16) DEFAULT 'SUCCESS' NOT NULL,
	"metadata" jsonb,
	"diff" jsonb,
	"ip" varchar(64),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_logs_outcome" CHECK ("audit_logs"."outcome" in ('SUCCESS','FAILURE','DENIED'))
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_type" varchar(48) NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"payload" jsonb NOT NULL,
	"result" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by" varchar(64),
	"completed_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_status" CHECK ("jobs"."status" in ('PENDING','RUNNING','SUCCEEDED','FAILED','DEAD')),
	CONSTRAINT "jobs_attempts_non_negative" CHECK ("jobs"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "message_thread_participants" (
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_thread_participants_thread_id_user_id_pk" PRIMARY KEY("thread_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "message_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "message_thread_kind" DEFAULT 'DIRECT' NOT NULL,
	"subject" varchar(200),
	"context_type" varchar(48),
	"context_id" uuid,
	"last_message_at" timestamp with time zone,
	"is_closed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"body" text NOT NULL,
	"is_removed" boolean DEFAULT false NOT NULL,
	"removed_reason" text,
	"removed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	CONSTRAINT "messages_body_not_blank" CHECK (length(btrim("messages"."body")) > 0)
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid NOT NULL,
	"key" varchar(64) NOT NULL,
	"in_app_enabled" boolean DEFAULT true NOT NULL,
	"email_enabled" boolean DEFAULT false NOT NULL,
	"email_digest" varchar(16) DEFAULT 'IMMEDIATE' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_user_id_key_pk" PRIMARY KEY("user_id","key"),
	CONSTRAINT "notification_preferences_digest" CHECK ("notification_preferences"."email_digest" in ('IMMEDIATE','DAILY','WEEKLY','NEVER'))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"key" varchar(64) NOT NULL,
	"channel" "notification_channel" DEFAULT 'IN_APP' NOT NULL,
	"title" varchar(200) NOT NULL,
	"body" text NOT NULL,
	"action_url" text,
	"subject_type" varchar(48),
	"subject_id" uuid,
	"dedupe_key" varchar(160),
	"payload" jsonb,
	"read_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"failure_reason" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limit_buckets" (
	"key" varchar(200) NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_limit_buckets_key_window_start_pk" PRIMARY KEY("key","window_start"),
	CONSTRAINT "rate_limit_count_non_negative" CHECK ("rate_limit_buckets"."count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_links" ADD CONSTRAINT "profile_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_privacy" ADD CONSTRAINT "profile_privacy_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_capabilities" ADD CONSTRAINT "role_capabilities_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_applied_by_users_id_fk" FOREIGN KEY ("applied_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "achievements" ADD CONSTRAINT "achievements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "achievements" ADD CONSTRAINT "achievements_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_administered_by_users_id_fk" FOREIGN KEY ("administered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "certifications" ADD CONSTRAINT "certifications_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education" ADD CONSTRAINT "education_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education" ADD CONSTRAINT "education_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences" ADD CONSTRAINT "experiences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences" ADD CONSTRAINT "experiences_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_skills" ADD CONSTRAINT "user_skills_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_skills" ADD CONSTRAINT "user_skills_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_skills" ADD CONSTRAINT "user_skills_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_metrics" ADD CONSTRAINT "project_metrics_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tags" ADD CONSTRAINT "project_tags_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_admin_id_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_insights" ADD CONSTRAINT "ai_insights_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_insights" ADD CONSTRAINT "ai_insights_twin_id_ai_twins_id_fk" FOREIGN KEY ("twin_id") REFERENCES "public"."ai_twins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_twins" ADD CONSTRAINT "ai_twins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "potential_assessments" ADD CONSTRAINT "potential_assessments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "potential_assessments" ADD CONSTRAINT "potential_assessments_twin_id_ai_twins_id_fk" FOREIGN KEY ("twin_id") REFERENCES "public"."ai_twins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "potential_dimension_scores" ADD CONSTRAINT "potential_dimension_scores_assessment_id_potential_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."potential_assessments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_expertise" ADD CONSTRAINT "mentor_expertise_mentor_profile_id_mentor_profiles_id_fk" FOREIGN KEY ("mentor_profile_id") REFERENCES "public"."mentor_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_feedback" ADD CONSTRAINT "mentor_feedback_session_id_mentor_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."mentor_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_feedback" ADD CONSTRAINT "mentor_feedback_mentor_profile_id_mentor_profiles_id_fk" FOREIGN KEY ("mentor_profile_id") REFERENCES "public"."mentor_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_feedback" ADD CONSTRAINT "mentor_feedback_mentee_id_users_id_fk" FOREIGN KEY ("mentee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_profiles" ADD CONSTRAINT "mentor_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_requests" ADD CONSTRAINT "mentor_requests_mentor_profile_id_mentor_profiles_id_fk" FOREIGN KEY ("mentor_profile_id") REFERENCES "public"."mentor_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_requests" ADD CONSTRAINT "mentor_requests_mentee_id_users_id_fk" FOREIGN KEY ("mentee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_sessions" ADD CONSTRAINT "mentor_sessions_request_id_mentor_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."mentor_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_sessions" ADD CONSTRAINT "mentor_sessions_mentor_profile_id_mentor_profiles_id_fk" FOREIGN KEY ("mentor_profile_id") REFERENCES "public"."mentor_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentor_sessions" ADD CONSTRAINT "mentor_sessions_mentee_id_users_id_fk" FOREIGN KEY ("mentee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_matches" ADD CONSTRAINT "opportunity_matches_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_matches" ADD CONSTRAINT "opportunity_matches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "talent_index" ADD CONSTRAINT "talent_index_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_campaigns" ADD CONSTRAINT "support_campaigns_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_campaigns" ADD CONSTRAINT "support_campaigns_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_campaigns" ADD CONSTRAINT "support_campaigns_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_contributions" ADD CONSTRAINT "support_contributions_campaign_id_support_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."support_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_contributions" ADD CONSTRAINT "support_contributions_contributor_id_users_id_fk" FOREIGN KEY ("contributor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_contributions" ADD CONSTRAINT "support_contributions_milestone_id_support_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "public"."support_milestones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_disputes" ADD CONSTRAINT "support_disputes_contribution_id_support_contributions_id_fk" FOREIGN KEY ("contribution_id") REFERENCES "public"."support_contributions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_disputes" ADD CONSTRAINT "support_disputes_campaign_id_support_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."support_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_disputes" ADD CONSTRAINT "support_disputes_raised_by_users_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_disputes" ADD CONSTRAINT "support_disputes_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_milestones" ADD CONSTRAINT "support_milestones_campaign_id_support_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."support_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_milestones" ADD CONSTRAINT "support_milestones_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_state_history" ADD CONSTRAINT "support_state_history_contribution_id_support_contributions_id_fk" FOREIGN KEY ("contribution_id") REFERENCES "public"."support_contributions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_state_history" ADD CONSTRAINT "support_state_history_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_thread_participants" ADD CONSTRAINT "message_thread_participants_thread_id_message_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."message_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_thread_participants" ADD CONSTRAINT "message_thread_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_thread_id_message_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."message_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_tokens_hash_uq" ON "email_verification_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "email_tokens_user_idx" ON "email_verification_tokens" USING btree ("user_id","purpose");--> statement-breakpoint
CREATE INDEX "email_tokens_expires_idx" ON "email_verification_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "organization_members_user_idx" ON "organization_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_slug_uq" ON "organizations" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "organizations_type_idx" ON "organizations" USING btree ("type");--> statement-breakpoint
CREATE INDEX "profile_links_user_idx" ON "profile_links" USING btree ("user_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "profile_privacy_user_section_uq" ON "profile_privacy" USING btree ("user_id","section");--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_user_uq" ON "profiles" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "profiles_location_idx" ON "profiles" USING btree ("location");--> statement-breakpoint
CREATE UNIQUE INDEX "roles_code_uq" ON "roles" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_uq" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_at_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "sessions_active_idx" ON "sessions" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE INDEX "sessions_ip_idx" ON "sessions" USING btree ("ip");--> statement-breakpoint
CREATE INDEX "user_roles_role_idx" ON "user_roles" USING btree ("role_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_normalized_uq" ON "users" USING btree ("email_normalized");--> statement-breakpoint
CREATE UNIQUE INDEX "users_handle_uq" ON "users" USING btree ("handle");--> statement-breakpoint
CREATE INDEX "users_status_idx" ON "users" USING btree ("status");--> statement-breakpoint
CREATE INDEX "users_created_at_idx" ON "users" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "users_is_demo_idx" ON "users" USING btree ("is_demo");--> statement-breakpoint
CREATE INDEX "document_extractions_document_idx" ON "document_extractions" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "document_extractions_status_idx" ON "document_extractions" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "document_extractions_active_uq" ON "document_extractions" USING btree ("document_id") WHERE "document_extractions"."status" <> 'DISCARDED';--> statement-breakpoint
CREATE INDEX "documents_user_idx" ON "documents" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "documents_status_idx" ON "documents" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_storage_key_uq" ON "documents" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "achievements_user_idx" ON "achievements" USING btree ("user_id","achieved_on");--> statement-breakpoint
CREATE INDEX "achievements_type_idx" ON "achievements" USING btree ("achievement_type");--> statement-breakpoint
CREATE INDEX "assessments_user_idx" ON "assessments" USING btree ("user_id","taken_at");--> statement-breakpoint
CREATE INDEX "assessments_skill_idx" ON "assessments" USING btree ("skill_slug");--> statement-breakpoint
CREATE INDEX "certifications_user_idx" ON "certifications" USING btree ("user_id","issued_on");--> statement-breakpoint
CREATE INDEX "education_user_idx" ON "education" USING btree ("user_id","end_date");--> statement-breakpoint
CREATE INDEX "experiences_user_idx" ON "experiences" USING btree ("user_id","start_date");--> statement-breakpoint
CREATE INDEX "goals_user_idx" ON "goals" USING btree ("user_id","horizon");--> statement-breakpoint
CREATE INDEX "learning_user_idx" ON "learning_activities" USING btree ("user_id","activity_type");--> statement-breakpoint
CREATE INDEX "learning_started_idx" ON "learning_activities" USING btree ("user_id","started_on");--> statement-breakpoint
CREATE INDEX "project_skills_skill_idx" ON "project_skills" USING btree ("skill_id");--> statement-breakpoint
CREATE UNIQUE INDEX "skills_slug_uq" ON "skills" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "skills_category_idx" ON "skills" USING btree ("category");--> statement-breakpoint
CREATE INDEX "skills_domain_idx" ON "skills" USING btree ("domain");--> statement-breakpoint
CREATE INDEX "skills_usage_idx" ON "skills" USING btree ("usage_count");--> statement-breakpoint
CREATE UNIQUE INDEX "user_skills_user_skill_uq" ON "user_skills" USING btree ("user_id","skill_id");--> statement-breakpoint
CREATE INDEX "user_skills_user_level_idx" ON "user_skills" USING btree ("user_id","level");--> statement-breakpoint
CREATE INDEX "user_skills_skill_idx" ON "user_skills" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "user_skills_verified_idx" ON "user_skills" USING btree ("verification_status");--> statement-breakpoint
CREATE INDEX "project_members_user_idx" ON "project_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_metrics_project_key_time_uq" ON "project_metrics" USING btree ("project_id","metric_key","recorded_at");--> statement-breakpoint
CREATE INDEX "project_metrics_lookup_idx" ON "project_metrics" USING btree ("project_id","metric_key","recorded_at");--> statement-breakpoint
CREATE INDEX "project_milestones_project_idx" ON "project_milestones" USING btree ("project_id","order_index");--> statement-breakpoint
CREATE INDEX "project_milestones_status_idx" ON "project_milestones" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "project_milestones_order_uq" ON "project_milestones" USING btree ("project_id","order_index");--> statement-breakpoint
CREATE INDEX "project_tags_tag_idx" ON "project_tags" USING btree ("tag");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_slug_uq" ON "projects" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "projects_owner_idx" ON "projects" USING btree ("owner_id","updated_at");--> statement-breakpoint
CREATE INDEX "projects_status_idx" ON "projects" USING btree ("status");--> statement-breakpoint
CREATE INDEX "projects_domain_idx" ON "projects" USING btree ("domain");--> statement-breakpoint
CREATE INDEX "projects_public_updated_idx" ON "projects" USING btree ("is_public","updated_at");--> statement-breakpoint
CREATE INDEX "evidence_subject_idx" ON "evidence" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "evidence_user_idx" ON "evidence" USING btree ("user_id","captured_at");--> statement-breakpoint
CREATE INDEX "evidence_status_idx" ON "evidence" USING btree ("verification_status");--> statement-breakpoint
CREATE INDEX "evidence_current_idx" ON "evidence" USING btree ("subject_type","subject_id") WHERE "evidence"."is_current" = true and "evidence"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "moderation_target_idx" ON "moderation_actions" USING btree ("target_user_id","created_at");--> statement-breakpoint
CREATE INDEX "moderation_admin_idx" ON "moderation_actions" USING btree ("admin_id","created_at");--> statement-breakpoint
CREATE INDEX "moderation_action_idx" ON "moderation_actions" USING btree ("action");--> statement-breakpoint
CREATE INDEX "reports_status_idx" ON "reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "reports_target_idx" ON "reports" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "reports_reporter_idx" ON "reports" USING btree ("reporter_id");--> statement-breakpoint
CREATE INDEX "verification_records_evidence_idx" ON "verification_records" USING btree ("evidence_id","decided_at");--> statement-breakpoint
CREATE INDEX "verification_records_reviewer_idx" ON "verification_records" USING btree ("reviewer_id","decided_at");--> statement-breakpoint
CREATE INDEX "verification_records_pending_idx" ON "verification_records" USING btree ("decision","decided_at") WHERE "verification_records"."decision" = 'NEEDS_INFO';--> statement-breakpoint
CREATE INDEX "verification_records_review_queue_idx" ON "verification_records" USING btree ("decided_at");--> statement-breakpoint
CREATE INDEX "ai_insights_user_kind_idx" ON "ai_insights" USING btree ("user_id","insight_kind","created_at");--> statement-breakpoint
CREATE INDEX "ai_insights_twin_idx" ON "ai_insights" USING btree ("twin_id");--> statement-breakpoint
CREATE INDEX "ai_runs_user_idx" ON "ai_runs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_runs_prompt_idx" ON "ai_runs" USING btree ("prompt_key","created_at");--> statement-breakpoint
CREATE INDEX "ai_runs_status_idx" ON "ai_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "ai_runs_created_idx" ON "ai_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_runs_cost_idx" ON "ai_runs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_twins_user_version_uq" ON "ai_twins" USING btree ("user_id","version");--> statement-breakpoint
CREATE INDEX "ai_twins_user_current_idx" ON "ai_twins" USING btree ("user_id","generated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_twins_one_current_uq" ON "ai_twins" USING btree ("user_id") WHERE "ai_twins"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "ai_twins_context_hash_idx" ON "ai_twins" USING btree ("context_hash");--> statement-breakpoint
CREATE INDEX "potential_assessments_user_idx" ON "potential_assessments" USING btree ("user_id","computed_at");--> statement-breakpoint
CREATE INDEX "potential_assessments_snapshot_idx" ON "potential_assessments" USING btree ("user_id","evidence_snapshot_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "potential_dimension_assessment_uq" ON "potential_dimension_scores" USING btree ("assessment_id","dimension");--> statement-breakpoint
CREATE INDEX "potential_dimension_dimension_idx" ON "potential_dimension_scores" USING btree ("dimension");--> statement-breakpoint
CREATE INDEX "mentor_expertise_skill_idx" ON "mentor_expertise" USING btree ("skill_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mentor_feedback_session_uq" ON "mentor_feedback" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "mentor_feedback_mentee_idx" ON "mentor_feedback" USING btree ("mentee_id","created_at");--> statement-breakpoint
CREATE INDEX "mentor_feedback_mentor_idx" ON "mentor_feedback" USING btree ("mentor_profile_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mentor_profiles_user_uq" ON "mentor_profiles" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mentor_profiles_availability_idx" ON "mentor_profiles" USING btree ("availability");--> statement-breakpoint
CREATE INDEX "mentor_requests_mentor_idx" ON "mentor_requests" USING btree ("mentor_profile_id","status","created_at");--> statement-breakpoint
CREATE INDEX "mentor_requests_mentee_idx" ON "mentor_requests" USING btree ("mentee_id","status");--> statement-breakpoint
CREATE INDEX "mentor_sessions_mentor_idx" ON "mentor_sessions" USING btree ("mentor_profile_id","scheduled_start");--> statement-breakpoint
CREATE INDEX "mentor_sessions_mentee_idx" ON "mentor_sessions" USING btree ("mentee_id","scheduled_start");--> statement-breakpoint
CREATE INDEX "mentor_sessions_status_idx" ON "mentor_sessions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "opportunities_type_status_idx" ON "opportunities" USING btree ("opportunity_type","status");--> statement-breakpoint
CREATE INDEX "opportunities_org_idx" ON "opportunities" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "opportunities_posted_by_idx" ON "opportunities" USING btree ("posted_by");--> statement-breakpoint
CREATE INDEX "opportunities_deadline_idx" ON "opportunities" USING btree ("application_deadline");--> statement-breakpoint
CREATE INDEX "opportunities_featured_idx" ON "opportunities" USING btree ("is_featured","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunity_matches_uq" ON "opportunity_matches" USING btree ("opportunity_id","user_id");--> statement-breakpoint
CREATE INDEX "opportunity_matches_user_score_idx" ON "opportunity_matches" USING btree ("user_id","score");--> statement-breakpoint
CREATE INDEX "opportunity_matches_opp_idx" ON "opportunity_matches" USING btree ("opportunity_id","score");--> statement-breakpoint
CREATE INDEX "talent_index_evidence_strength_idx" ON "talent_index" USING btree ("evidence_strength");--> statement-breakpoint
CREATE INDEX "talent_index_skills_gin_idx" ON "talent_index" USING gin ("skill_slugs");--> statement-breakpoint
CREATE INDEX "talent_index_domains_gin_idx" ON "talent_index" USING gin ("domains");--> statement-breakpoint
CREATE INDEX "support_campaigns_owner_idx" ON "support_campaigns" USING btree ("owner_id","state");--> statement-breakpoint
CREATE INDEX "support_campaigns_project_idx" ON "support_campaigns" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "support_campaigns_state_idx" ON "support_campaigns" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "support_campaigns_kind_idx" ON "support_campaigns" USING btree ("support_kind");--> statement-breakpoint
CREATE INDEX "support_contributions_campaign_idx" ON "support_contributions" USING btree ("campaign_id","state");--> statement-breakpoint
CREATE INDEX "support_contributions_contributor_idx" ON "support_contributions" USING btree ("contributor_id","created_at");--> statement-breakpoint
CREATE INDEX "support_contributions_milestone_idx" ON "support_contributions" USING btree ("milestone_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "support_contributions_provider_ref_uq" ON "support_contributions" USING btree ("campaign_id","provider_ref") WHERE "support_contributions"."provider_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "support_contributions_idempotency_uq" ON "support_contributions" USING btree ("contributor_id","idempotency_key") WHERE "support_contributions"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "support_disputes_campaign_idx" ON "support_disputes" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "support_disputes_status_idx" ON "support_disputes" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "support_disputes_open_per_contribution_uq" ON "support_disputes" USING btree ("contribution_id") WHERE "support_disputes"."status" in ('OPEN','UNDER_REVIEW');--> statement-breakpoint
CREATE INDEX "support_milestones_campaign_idx" ON "support_milestones" USING btree ("campaign_id","order_index");--> statement-breakpoint
CREATE INDEX "support_milestones_status_idx" ON "support_milestones" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "support_milestones_order_uq" ON "support_milestones" USING btree ("campaign_id","order_index");--> statement-breakpoint
CREATE INDEX "support_state_history_contribution_idx" ON "support_state_history" USING btree ("contribution_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_target_idx" ON "audit_logs" USING btree ("target_type","target_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_action_idx" ON "audit_logs" USING btree ("action","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "jobs_claim_idx" ON "jobs" USING btree ("status","run_after");--> statement-breakpoint
CREATE INDEX "jobs_type_idx" ON "jobs" USING btree ("job_type","created_at");--> statement-breakpoint
CREATE INDEX "message_thread_participants_user_idx" ON "message_thread_participants" USING btree ("user_id","last_read_at");--> statement-breakpoint
CREATE INDEX "message_threads_last_message_idx" ON "message_threads" USING btree ("last_message_at");--> statement-breakpoint
CREATE INDEX "message_threads_context_idx" ON "message_threads" USING btree ("context_type","context_id");--> statement-breakpoint
CREATE INDEX "messages_thread_created_idx" ON "messages" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "messages_sender_idx" ON "messages" USING btree ("sender_id");--> statement-breakpoint
CREATE INDEX "notifications_user_unread_idx" ON "notifications" USING btree ("user_id","created_at") WHERE "notifications"."read_at" is null;--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_delivery_idx" ON "notifications" USING btree ("channel","delivered_at");--> statement-breakpoint
CREATE INDEX "notifications_subject_idx" ON "notifications" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_dedupe_uq" ON "notifications" USING btree ("user_id","dedupe_key") WHERE "notifications"."dedupe_key" is not null;--> statement-breakpoint
CREATE INDEX "rate_limit_expires_idx" ON "rate_limit_buckets" USING btree ("expires_at");