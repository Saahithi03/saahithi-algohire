import { sql } from 'drizzle-orm';
import {
  bigserial,
  index,
  uniqueIndex,
  boolean,
  check,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { ROLES } from '@skillpass/shared';

export const roleEnum = pgEnum('role', ROLES);

export const BATCH_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'DISTRICT_REVIEW',
  'STATE_REVIEW',
  'APPROVED',
  'REJECTED',
  'SENT_BACK',
] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];
export const batchStatusEnum = pgEnum('batch_status', BATCH_STATUSES);
export const batchActionEnum = pgEnum('batch_action', ['SUBMIT', 'DISTRICT_APPROVE', 'STATE_APPROVE', 'REJECT', 'SEND_BACK']);
export const approvalStepEnum = pgEnum('approval_step', ['DISTRICT', 'STATE']);
export const certificateStatusEnum = pgEnum('certificate_status', ['VALID', 'CANCELLED']);

const tz = { withTimezone: true } as const;
const createdAt = () => timestamp('created_at', tz).notNull().defaultNow();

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

/**
 * Qualification rules as data. APPEND-ONLY: a change inserts version N+1;
 * a trigger (migration 0002) rejects UPDATE/DELETE so history can't be rewritten.
 * UNIQUE(course_id, version) makes two concurrent "next version" inserts collide
 * instead of silently producing duplicates.
 */
export const courseRuleVersions = pgTable(
  'course_rule_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id),
    version: integer('version').notNull(),
    minAttendance: integer('min_attendance').notNull(),
    minMarks: integer('min_marks').notNull(),
    practicalRequired: boolean('practical_required').notNull(),
    effectiveFrom: timestamp('effective_from', tz).notNull().defaultNow(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    reason: text('reason').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('course_rule_versions_course_version_uq').on(t.courseId, t.version),
    check('rule_version_positive', sql`${t.version} >= 1`),
    check('rule_attendance_range', sql`${t.minAttendance} BETWEEN 0 AND 100`),
    check('rule_marks_range', sql`${t.minMarks} BETWEEN 0 AND 100`),
  ],
);

/**
 * A batch of candidates from one centre for one course.
 * `version` is the optimistic-lock counter: every state change is
 * `UPDATE ... WHERE id = $1 AND version = $2` and bumps it.
 * `rule_version_id` is locked at first submission — any non-DRAFT batch must have one.
 */
export const batches = pgTable(
  'batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    centreId: text('centre_id')
      .notNull()
      .references(() => trainingCentres.id),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id),
    name: text('name').notNull(),
    status: batchStatusEnum('status').notNull().default('DRAFT'),
    version: integer('version').notNull().default(0),
    /** Incremented on every submit; approvals only count within the current round. */
    reviewRound: integer('review_round').notNull().default(0),
    ruleVersionId: uuid('rule_version_id').references(() => courseRuleVersions.id),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    submittedAt: timestamp('submitted_at', tz),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', tz).notNull().defaultNow(),
  },
  (t) => [
    check('submitted_batch_has_rule', sql`${t.status} = 'DRAFT' OR ${t.ruleVersionId} IS NOT NULL`),
  ],
);

/**
 * Candidates in a batch. `candidate_ref` is the person's stable programme ID
 * (same person across batches). Evaluation results are stored alongside the
 * rule version that produced them, so every decision can be explained later.
 */
export const candidates = pgTable(
  'candidates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id),
    candidateRef: text('candidate_ref').notNull(),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull(),
    attendancePct: integer('attendance_pct').notNull(),
    marks: integer('marks').notNull(),
    practicalPassed: boolean('practical_passed').notNull(),
    qualified: boolean('qualified'),
    reasons: jsonb('reasons').$type<string[]>(),
    evaluatedRuleVersionId: uuid('evaluated_rule_version_id').references(() => courseRuleVersions.id),
    evaluatedAt: timestamp('evaluated_at', tz),
    /** Why a qualified candidate got no certificate (e.g. already certified for this course). */
    issuanceNote: text('issuance_note'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('candidates_batch_ref_uq').on(t.batchId, t.candidateRef),
    check('candidate_attendance_range', sql`${t.attendancePct} BETWEEN 0 AND 100`),
    check('candidate_marks_range', sql`${t.marks} BETWEEN 0 AND 100`),
  ],
);

/**
 * One row per officer approval. UNIQUE(batch_id, review_round, officer_id): the
 * database itself refuses a second approval by the same officer in the same round,
 * so the district quorum always means N *distinct* officers.
 * (Per round rather than per batch, so a sent-back batch gets a fresh review.)
 */
export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id),
    reviewRound: integer('review_round').notNull(),
    step: approvalStepEnum('step').notNull(),
    officerId: text('officer_id')
      .notNull()
      .references(() => users.id),
    officerRole: roleEnum('officer_role').notNull(),
    ruleVersionId: uuid('rule_version_id')
      .notNull()
      .references(() => courseRuleVersions.id),
    decidedAt: timestamp('decided_at', tz).notNull().defaultNow(),
  },
  (t) => [unique('approvals_batch_round_officer_uq').on(t.batchId, t.reviewRound, t.officerId)],
);

/** Audit trail: one row per batch action — who, which role, when, why, under which rule. */
export const batchTransitions = pgTable(
  'batch_transitions',
  {
  id: uuid('id').primaryKey().defaultRandom(),
  batchId: uuid('batch_id')
    .notNull()
    .references(() => batches.id),
  action: batchActionEnum('action').notNull(),
  fromStatus: batchStatusEnum('from_status').notNull(),
  toStatus: batchStatusEnum('to_status').notNull(),
  actorId: text('actor_id')
    .notNull()
    .references(() => users.id),
  actorRole: roleEnum('actor_role').notNull(),
  reason: text('reason'),
  ruleVersionId: uuid('rule_version_id').references(() => courseRuleVersions.id),
  batchVersion: integer('batch_version').notNull(),
  at: timestamp('at', tz).notNull().defaultNow(),
  },
  (t) => [
    check(
      'transition_reason_required',
      sql`${t.action} NOT IN ('REJECT', 'SEND_BACK') OR length(trim(coalesce(${t.reason}, ''))) > 0`,
    ),
  ],
);

/**
 * Issued certificates (issuance owns the source of truth).
 * Invariants enforced by the DATABASE:
 *  - certificate_number is unique (deterministic number + constraint = a retried
 *    approval can never mint a second number for the same candidate),
 *  - one certificate per candidate row (candidate_id unique),
 *  - partial unique index: at most ONE VALID certificate per (person, course).
 * `version` is the aggregate version stamped on every event about this certificate.
 */
export const certificates = pgTable(
  'certificates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    certificateNumber: text('certificate_number').notNull().unique(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id),
    candidateId: uuid('candidate_id')
      .notNull()
      .unique()
      .references(() => candidates.id),
    candidateRef: text('candidate_ref').notNull(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id),
    status: certificateStatusEnum('status').notNull().default('VALID'),
    version: integer('version').notNull().default(1),
    issuedAt: timestamp('issued_at', tz).notNull().defaultNow(),
    cancelledAt: timestamp('cancelled_at', tz),
    cancelledBy: text('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    uniqueIndex('certificates_one_valid_per_candidate_course')
      .on(t.candidateRef, t.courseId)
      .where(sql`${t.status} = 'VALID'`),
  ],
);

/**
 * Transactional outbox. Rows are written in the SAME transaction as the state
 * change they describe, so "state changed" and "event will be published" are
 * atomic. The relay publishes unpublished rows in `id` order and stamps
 * `published_at`. Crash between publish and stamp -> republished -> consumers dedupe.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    eventId: uuid('event_id').notNull().unique().defaultRandom(),
    type: text('type').notNull(),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: text('aggregate_id').notNull(),
    aggregateVersion: integer('aggregate_version').notNull(),
    payload: jsonb('payload').notNull(),
    correlationId: text('correlation_id').notNull(),
    occurredAt: timestamp('occurred_at', tz).notNull().defaultNow(),
    publishedAt: timestamp('published_at', tz),
  },
  (t) => [index('outbox_unpublished_idx').on(t.id).where(sql`${t.publishedAt} IS NULL`)],
);
