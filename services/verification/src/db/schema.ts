import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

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
