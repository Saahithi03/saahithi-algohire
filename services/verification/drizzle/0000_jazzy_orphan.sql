CREATE TABLE "partner_api_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"partner_name" text NOT NULL,
	"key_hash" text NOT NULL,
	"rate_per_sec" integer DEFAULT 5 NOT NULL,
	"burst" integer DEFAULT 10 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_api_keys_key_hash_unique" UNIQUE("key_hash")
);
