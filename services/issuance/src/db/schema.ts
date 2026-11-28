import { sql } from 'drizzle-orm';
import { check, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { ROLES } from '@skillpass/shared';

export const roleEnum = pgEnum('role', ROLES);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const courses = pgTable('courses', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const trainingCentres = pgTable('training_centres', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  district: text('district').notNull(),
  createdAt: createdAt(),
});

/** User directory backing the auth stub. A CENTRE user must belong to a centre (DB-enforced). */
export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    role: roleEnum('role').notNull(),
    centreId: text('centre_id').references(() => trainingCentres.id),
    district: text('district'),
    createdAt: createdAt(),
  },
  (t) => [check('centre_user_has_centre', sql`${t.role} <> 'CENTRE' OR ${t.centreId} IS NOT NULL`)],
);
