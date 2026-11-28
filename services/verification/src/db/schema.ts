import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Partner API keys. Only the SHA-256 hash is stored: keys are long random
 * secrets, so a fast hash is sufficient (no need for bcrypt-style stretching),
 * and it lets us look a key up by hash in O(1).
 * Rate-limit settings live on the key so each partner has its own bucket.
 */
export const partnerApiKeys = pgTable('partner_api_keys', {
  id: text('id').primaryKey(),
  partnerName: text('partner_name').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  ratePerSec: integer('rate_per_sec').notNull().default(5),
  burst: integer('burst').notNull().default(10),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * READ MODEL: verification's own copy of certificate state, built only from events.
 * Contains no personal data beyond a masked name. `aggregate_version` lets the
 * projector ignore stale or out-of-order events.
 */
export const certificates = pgTable(
  'certificates',
  {
    certificateId: uuid('certificate_id').primaryKey(),
    certificateNumber: text('certificate_number').notNull().unique(),
    status: text('status').notNull(),
    courseId: text('course_id').notNull(),
    courseName: text('course_name').notNull(),
    holderNameMasked: text('holder_name_masked').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    aggregateVersion: integer('aggregate_version').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('certificate_status_valid', sql`${t.status} IN ('VALID', 'CANCELLED')`)],
);

/**
 * Idempotency ledger. The event_id is inserted in the SAME transaction as the
 * projection change, so "applied" and "recorded as applied" can't diverge:
 * a redelivered event finds its id here and becomes a no-op.
 */
export const processedEvents = pgTable('processed_events', {
  eventId: uuid('event_id').primaryKey(),
  type: text('type').notNull(),
  streamId: text('stream_id').notNull(),
  correlationId: text('correlation_id').notNull(),
  outcome: text('outcome').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
});
