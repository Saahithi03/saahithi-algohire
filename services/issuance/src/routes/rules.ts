import { asc, eq, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError, isUniqueViolation, requireRole } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { courseRuleVersions, courses } from '../db/schema.js';
import { findCurrentRule } from '../domain/rules-repo.js';

const NewRuleSchema = z.object({
  minAttendance: z.number().int().min(0).max(100),
  minMarks: z.number().int().min(0).max(100),
  practicalRequired: z.boolean(),
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
  reason: z.string().trim().min(1, 'A reason is required for every rule change'),
});

export const rulesRouter = (db: Db) => {
  const r = Router();

  /** Courses with the rule currently in force (what a batch submitted now would lock to). */
  r.get('/courses', async (_req, res) => {
    const all = await db.select().from(courses).orderBy(asc(courses.name));
    const withRules = await Promise.all(all.map(async (c) => ({ ...c, currentRule: (await findCurrentRule(db, c.id)) ?? null })));
    res.json({ courses: withRules });
  });

  r.get('/courses/:courseId/rules', async (req, res) => {
    const versions = await db
      .select()
      .from(courseRuleVersions)
      .where(eq(courseRuleVersions.courseId, String(req.params.courseId)))
      .orderBy(asc(courseRuleVersions.version));
    res.json({ courseId: String(req.params.courseId), versions });
  });

  /** Changing a rule = inserting the next version. Old versions are never touched. */
  r.post('/courses/:courseId/rules', requireRole('STATE_OFFICER'), async (req, res) => {
    const body = NewRuleSchema.parse(req.body);
    const courseId = String(req.params.courseId);
    const [course] = await db.select().from(courses).where(eq(courses.id, courseId));
    if (!course) throw new HttpError(404, 'Course not found');

    try {
      const [row] = await db
        .insert(courseRuleVersions)
        .values({
          courseId,
          // next version computed in the same statement; a concurrent insert that
          // computes the same number hits UNIQUE(course_id, version) -> 409.
          version: sql`(select coalesce(max(version), 0) + 1 from course_rule_versions where course_id = ${courseId})`,
          minAttendance: body.minAttendance,
          minMarks: body.minMarks,
          practicalRequired: body.practicalRequired,
          effectiveFrom: body.effectiveFrom ? new Date(body.effectiveFrom) : undefined,
          createdBy: req.actor!.id,
          reason: body.reason,
        })
        .returning();
      res.status(201).json(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, 'Concurrent rule change, please retry');
      throw err;
    }
  });

  return r;
};
