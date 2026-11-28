CREATE TABLE "certificates" (
	"certificate_id" uuid PRIMARY KEY NOT NULL,
	"certificate_number" text NOT NULL,
	"status" text NOT NULL,
	"course_id" text NOT NULL,
	"course_name" text NOT NULL,
	"holder_name_masked" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"aggregate_version" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "certificates_certificate_number_unique" UNIQUE("certificate_number"),
	CONSTRAINT "certificate_status_valid" CHECK ("certificates"."status" IN ('VALID', 'CANCELLED'))
);
--> statement-breakpoint
CREATE TABLE "processed_events" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"stream_id" text NOT NULL,
	"correlation_id" text NOT NULL,
	"outcome" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
