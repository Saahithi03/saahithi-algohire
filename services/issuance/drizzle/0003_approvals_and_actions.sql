CREATE TYPE "public"."approval_step" AS ENUM('DISTRICT', 'STATE');--> statement-breakpoint
CREATE TYPE "public"."batch_action" AS ENUM('SUBMIT', 'DISTRICT_APPROVE', 'STATE_APPROVE', 'REJECT', 'SEND_BACK');--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"review_round" integer NOT NULL,
	"step" "approval_step" NOT NULL,
	"officer_id" text NOT NULL,
	"officer_role" "role" NOT NULL,
	"rule_version_id" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approvals_batch_round_officer_uq" UNIQUE("batch_id","review_round","officer_id")
);
--> statement-breakpoint
-- Hand-edited: existing audit rows predate this column and are all submissions,
-- so backfill them via a temporary default, then drop it so new rows must say their action.
ALTER TABLE "batch_transitions" ADD COLUMN "action" "batch_action" NOT NULL DEFAULT 'SUBMIT';--> statement-breakpoint
ALTER TABLE "batch_transitions" ALTER COLUMN "action" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "batches" ADD COLUMN "review_round" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Batches submitted before review rounds existed are in round 1.
UPDATE "batches" SET "review_round" = 1 WHERE "status" <> 'DRAFT';--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_officer_id_users_id_fk" FOREIGN KEY ("officer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_rule_version_id_course_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."course_rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_transitions" ADD CONSTRAINT "transition_reason_required" CHECK ("batch_transitions"."action" NOT IN ('REJECT', 'SEND_BACK') OR length(trim(coalesce("batch_transitions"."reason", ''))) > 0);