ALTER TABLE "verification_records" DROP CONSTRAINT "verification_records_evidence_id_evidence_id_fk";
--> statement-breakpoint
DROP INDEX "verification_records_pending_idx";--> statement-breakpoint
DROP INDEX "verification_records_evidence_idx";--> statement-breakpoint
ALTER TABLE "verification_records" ALTER COLUMN "evidence_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "verification_records" ADD COLUMN "subject_type" "evidence_subject_type" NOT NULL;--> statement-breakpoint
ALTER TABLE "verification_records" ADD COLUMN "subject_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "verification_records_subject_idx" ON "verification_records" USING btree ("subject_type","subject_id","decided_at");--> statement-breakpoint
CREATE INDEX "verification_records_needs_info_idx" ON "verification_records" USING btree ("decided_at") WHERE "verification_records"."decision" = 'NEEDS_INFO';--> statement-breakpoint
CREATE INDEX "verification_records_active_idx" ON "verification_records" USING btree ("subject_type","subject_id") WHERE "verification_records"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "verification_records_evidence_idx" ON "verification_records" USING btree ("evidence_id");