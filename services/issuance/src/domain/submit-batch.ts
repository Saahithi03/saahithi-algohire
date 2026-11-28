import { and, eq, sql } from 'drizzle-orm';
import { type Actor, HttpError } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { batchTransitions, batches, candidates } from '../db/schema.js';
import { evaluate } from './qualification.js';
import { findCurrentRule, findRuleById } from './rules-repo.js';

const SUBMITTABLE = ['DRAFT', 'SENT_BACK'] as const;

/**
 * Centre submits a batch. In ONE transaction:
 *  1. lock the batch to a rule version (the current one on first submission;
 *     a SENT_BACK batch keeps the rule it was first locked to),
 *  2. evaluate every candidate with the pure `evaluate()` and store result + reasons + rule id,
 *  3. move the batch to SUBMITTED with an optimistic-lock check on `version`,
 *  4. write the audit row.
 * If step 3 matches no row, someone else changed the batch first -> 409 and
 * the whole transaction (including candidate results) rolls back.
 */
export const submitBatch = async (db: Db, actor: Actor, batchId: string) =>
  db.transaction(async (tx) => {
    const [batch] = await tx.select().from(batches).where(eq(batches.id, batchId));
    // Another centre's batch is reported as not found: don't leak its existence.
    if (!batch || batch.centreId !== actor.centreId) throw new HttpError(404, 'Batch not found');
    if (!(SUBMITTABLE as readonly string[]).includes(batch.status)) {
      throw new HttpError(403, `A batch in status ${batch.status} cannot be submitted`);
    }

    const rule = batch.ruleVersionId
      ? await findRuleById(tx, batch.ruleVersionId)
      : await findCurrentRule(tx, batch.courseId);
    if (!rule) throw new HttpError(422, 'No qualification rule is in effect for this course');

    const rows = await tx.select().from(candidates).where(eq(candidates.batchId, batch.id));
    if (rows.length === 0) throw new HttpError(422, 'Batch has no candidates');

    const results = rows.map((c) => ({ id: c.id, ...evaluate(c, rule) }));

    // One round trip for the whole batch, regardless of size.
    await tx.execute(sql`
      UPDATE candidates AS c
         SET qualified = r.qualified,
             reasons = r.reasons,
             evaluated_rule_version_id = ${rule.id},
             evaluated_at = now()
        FROM jsonb_to_recordset(${JSON.stringify(results)}::jsonb)
             AS r(id uuid, qualified boolean, reasons jsonb)
       WHERE c.id = r.id AND c.batch_id = ${batch.id}`);

    const [updated] = await tx
      .update(batches)
      .set({
        status: 'SUBMITTED',
        version: sql`${batches.version} + 1`,
        ruleVersionId: rule.id,
        submittedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(batches.id, batch.id), eq(batches.version, batch.version)))
      .returning();
    if (!updated) throw new HttpError(409, 'Batch was changed by someone else, reload and retry');

    await tx.insert(batchTransitions).values({
      batchId: batch.id,
      fromStatus: batch.status,
      toStatus: 'SUBMITTED',
      actorId: actor.id,
      actorRole: actor.role,
      ruleVersionId: rule.id,
      batchVersion: updated.version,
    });

    const qualified = results.filter((r) => r.qualified).length;
    return {
      batch: updated,
      ruleVersion: { id: rule.id, version: rule.version },
      summary: { total: results.length, qualified, notQualified: results.length - qualified },
    };
  });
