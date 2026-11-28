import { and, eq, sql } from 'drizzle-orm';
import { type Actor, HttpError } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { batchTransitions, batches, candidates } from '../db/schema.js';
import { evaluate } from './qualification.js';
import { findCurrentRule, findRuleById } from './rules-repo.js';
import { authorize, nextStatus } from './state-machine.js';

/**
 * Centre submits a batch. In ONE transaction:
 *  1. read the batch and check owner + step; resolve the rule (the current one on
 *     first submission; a SENT_BACK batch keeps the rule it was first locked to),
 *  2. FIRST WRITE = the batch row, with the optimistic-lock check on `version`.
 *     0 rows -> someone changed the batch since step 1 -> 409.
 *  3. only now read the candidates and evaluate them with the pure `evaluate()`,
 *  4. write the audit row.
 *
 * LOCK ORDER RULE: every transaction that changes a batch or its candidates
 * locks the batch row first (upload does the same). One consistent order means
 * two such transactions queue on the batch row instead of deadlocking, and the
 * candidates read in step 3 are guaranteed to be the latest committed list.
 */
export const submitBatch = async (db: Db, actor: Actor, batchId: string) =>
  db.transaction(async (tx) => {
    const [batch] = await tx.select().from(batches).where(eq(batches.id, batchId));
    // Another centre's batch is reported as not found: don't leak its existence.
    if (!batch || batch.centreId !== actor.centreId) throw new HttpError(404, 'Batch not found');
    authorize('SUBMIT', batch.status, actor.role);

    const rule = batch.ruleVersionId
      ? await findRuleById(tx, batch.ruleVersionId)
      : await findCurrentRule(tx, batch.courseId);
    if (!rule) throw new HttpError(422, 'No qualification rule is in effect for this course');

    const [updated] = await tx
      .update(batches)
      .set({
        status: nextStatus('SUBMIT'),
        version: sql`${batches.version} + 1`,
        // Each submission opens a fresh review round: earlier approvals no longer count.
        reviewRound: sql`${batches.reviewRound} + 1`,
        ruleVersionId: rule.id,
        submittedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(batches.id, batch.id), eq(batches.version, batch.version)))
      .returning();
    if (!updated) throw new HttpError(409, 'Batch was changed by someone else, reload and retry');

    // We hold the batch row lock: no upload can be mid-flight on this batch.
    const rows = await tx.select().from(candidates).where(eq(candidates.batchId, batch.id));
    if (rows.length === 0) throw new HttpError(422, 'Batch has no candidates'); // rolls back step 2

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

    await tx.insert(batchTransitions).values({
      batchId: batch.id,
      action: 'SUBMIT',
      fromStatus: batch.status,
      toStatus: updated.status,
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
