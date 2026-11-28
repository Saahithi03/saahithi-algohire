import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Actor } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { batches, type BatchStatus, courseRuleVersions, courses, trainingCentres } from '../db/schema.js';

/**
 * Read-side queries for the UI. Visibility follows jurisdiction:
 *   CENTRE -> its own centre, DISTRICT_OFFICER -> centres in its district, STATE_OFFICER -> all.
 */
const summaryColumns = (actor: Actor) => ({
  batch: batches,
  centreName: trainingCentres.name,
  district: trainingCentres.district,
  courseName: courses.name,
  ruleVersion: courseRuleVersions.version,
  candidateCount: sql<number>`(select count(*)::int from candidates c where c.batch_id = ${batches.id})`,
  qualifiedCount: sql<number>`(select count(*)::int from candidates c where c.batch_id = ${batches.id} and c.qualified)`,
  districtApprovals: sql<number>`(select count(*)::int from approvals a
      where a.batch_id = ${batches.id} and a.review_round = ${batches.reviewRound} and a.step = 'DISTRICT')`,
  approvedByMe: sql<boolean>`exists(select 1 from approvals a
      where a.batch_id = ${batches.id} and a.review_round = ${batches.reviewRound} and a.officer_id = ${actor.id})`,
  certificateCount: sql<number>`(select count(*)::int from certificates ce where ce.batch_id = ${batches.id})`,
});

const visibleTo = (actor: Actor): SQL | undefined => {
  if (actor.role === 'CENTRE') return eq(batches.centreId, actor.centreId ?? '');
  if (actor.role === 'DISTRICT_OFFICER') return eq(trainingCentres.district, actor.district ?? '');
  return undefined;
};

const base = (db: Db, actor: Actor) =>
  db
    .select(summaryColumns(actor))
    .from(batches)
    .innerJoin(trainingCentres, eq(trainingCentres.id, batches.centreId))
    .innerJoin(courses, eq(courses.id, batches.courseId))
    .leftJoin(courseRuleVersions, eq(courseRuleVersions.id, batches.ruleVersionId));

type Row = Awaited<ReturnType<ReturnType<typeof base>['execute']>>[number];
const flatten = ({ batch, ...rest }: Row) => ({ ...batch, ...rest });

export const listBatches = async (db: Db, actor: Actor, statuses?: BatchStatus[]) => {
  const rows = await base(db, actor)
    .where(and(visibleTo(actor), statuses?.length ? inArray(batches.status, statuses) : undefined))
    .orderBy(desc(batches.updatedAt))
    .limit(200);
  return rows.map(flatten);
};

export const getBatchSummary = async (db: Db, actor: Actor, id: string) => {
  const [row] = await base(db, actor).where(and(eq(batches.id, id), visibleTo(actor)));
  return row ? flatten(row) : undefined;
};
