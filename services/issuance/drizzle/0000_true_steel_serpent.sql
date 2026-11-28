CREATE TYPE "public"."role" AS ENUM('CENTRE', 'DISTRICT_OFFICER', 'STATE_OFFICER');--> statement-breakpoint
CREATE TABLE "courses" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "training_centres" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"district" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"role" "role" NOT NULL,
	"centre_id" text,
	"district" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "centre_user_has_centre" CHECK ("users"."role" <> 'CENTRE' OR "users"."centre_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_centre_id_training_centres_id_fk" FOREIGN KEY ("centre_id") REFERENCES "public"."training_centres"("id") ON DELETE no action ON UPDATE no action;