import { and, desc, eq, lte, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client.js';
import { courseRuleVersions } from '../db/schema.js';

/**
 * The rule "in force" for a course: the highest version whose effective_from
 * has passed. A version scheduled for the future is ignored until its time.
 */
export const findCurrentRule = async (db: Db | Tx, courseId: string) => {
  const [rule] = await db
    .select()
    .from(courseRuleVersions)
    .where(and(eq(courseRuleVersions.courseId, courseId), lte(courseRuleVersions.effectiveFrom, sql`now()`)))
    .orderBy(desc(courseRuleVersions.version))
    .limit(1);
  return rule;
};

export const findRuleById = async (db: Db | Tx, id: string) => {
  const [rule] = await db.select().from(courseRuleVersions).where(eq(courseRuleVersions.id, id));
  return rule;
};
