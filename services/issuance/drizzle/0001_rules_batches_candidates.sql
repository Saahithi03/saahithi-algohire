CREATE TYPE "public"."batch_status" AS ENUM('DRAFT', 'SUBMITTED', 'DISTRICT_REVIEW', 'STATE_REVIEW', 'APPROVED', 'REJECTED', 'SENT_BACK');--> statement-breakpoint
CREATE TABLE "batch_transitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"from_status" "batch_status" NOT NULL,
	"to_status" "batch_status" NOT NULL,
	"actor_id" text NOT NULL,
	"actor_role" "role" NOT NULL,
	"reason" text,
	"rule_version_id" uuid,
	"batch_version" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"centre_id" text NOT NULL,
	"course_id" text NOT NULL,
	"name" text NOT NULL,
	"status" "batch_status" DEFAULT 'DRAFT' NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"rule_version_id" uuid,
	"created_by" text NOT NULL,
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submitted_batch_has_rule" CHECK ("batches"."status" = 'DRAFT' OR "batches"."rule_version_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"candidate_ref" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"attendance_pct" integer NOT NULL,
	"marks" integer NOT NULL,
	"practical_passed" boolean NOT NULL,
	"qualified" boolean,
	"reasons" jsonb,
	"evaluated_rule_version_id" uuid,
	"evaluated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidates_batch_ref_uq" UNIQUE("batch_id","candidate_ref"),
	CONSTRAINT "candidate_attendance_range" CHECK ("candidates"."attendance_pct" BETWEEN 0 AND 100),
	CONSTRAINT "candidate_marks_range" CHECK ("candidates"."marks" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "course_rule_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" text NOT NULL,
	"version" integer NOT NULL,
	"min_attendance" integer NOT NULL,
	"min_marks" integer NOT NULL,
	"practical_required" boolean NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_rule_versions_course_version_uq" UNIQUE("course_id","version"),
	CONSTRAINT "rule_version_positive" CHECK ("course_rule_versions"."version" >= 1),
	CONSTRAINT "rule_attendance_range" CHECK ("course_rule_versions"."min_attendance" BETWEEN 0 AND 100),
	CONSTRAINT "rule_marks_range" CHECK ("course_rule_versions"."min_marks" BETWEEN 0 AND 100)
);
--> statement-breakpoint
ALTER TABLE "batch_transitions" ADD CONSTRAINT "batch_transitions_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_transitions" ADD CONSTRAINT "batch_transitions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_transitions" ADD CONSTRAINT "batch_transitions_rule_version_id_course_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."course_rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_centre_id_training_centres_id_fk" FOREIGN KEY ("centre_id") REFERENCES "public"."training_centres"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_rule_version_id_course_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."course_rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_evaluated_rule_version_id_course_rule_versions_id_fk" FOREIGN KEY ("evaluated_rule_version_id") REFERENCES "public"."course_rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_rule_versions" ADD CONSTRAINT "course_rule_versions_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_rule_versions" ADD CONSTRAINT "course_rule_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;