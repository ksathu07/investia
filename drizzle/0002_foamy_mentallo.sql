CREATE TABLE "verification_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_type" "evidence_subject_type" NOT NULL,
	"subject_id" uuid NOT NULL,
	"evidence_id" uuid,
	"document_id" uuid,
	"requested_method" "verification_method" DEFAULT 'DOCUMENT' NOT NULL,
	"status" varchar(24) DEFAULT 'PENDING' NOT NULL,
	"note" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"assigned_to" uuid,
	"review_note" text,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verification_submissions_status" CHECK ("verification_submissions"."status" in ('PENDING','IN_REVIEW','APPROVED','REJECTED','NEEDS_INFO','WITHDRAWN')),
	CONSTRAINT "verification_submissions_decided_has_date" CHECK ("verification_submissions"."status" not in ('APPROVED','REJECTED','NEEDS_INFO') or "verification_submissions"."decided_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "verification_submissions" ADD CONSTRAINT "verification_submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_submissions" ADD CONSTRAINT "verification_submissions_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_submissions" ADD CONSTRAINT "verification_submissions_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_submissions" ADD CONSTRAINT "verification_submissions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "verification_submissions_user_idx" ON "verification_submissions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "verification_submissions_queue_idx" ON "verification_submissions" USING btree ("status","requested_at");--> statement-breakpoint
CREATE INDEX "verification_submissions_subject_idx" ON "verification_submissions" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "verification_submissions_assigned_idx" ON "verification_submissions" USING btree ("assigned_to","status");