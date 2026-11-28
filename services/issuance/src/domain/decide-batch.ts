import { and, count, eq, sql } from 'drizzle-orm';
import { type Actor, HttpError, isUniqueViolation } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { approvals, batchTransitions, batches, trainingCentres } from '../db/schema.js';
import { issueCertificates } from './issue-certificates.js';
import { type Action, authorize, nextStatus, REASON_REQUIRED } from './state-machine.js';

export type OfficerAction = Exclude<Action, 'SUBMIT'>;

/**
 * An officer acts on a batch (approve / reject / send back). ONE transaction:
 *
 *  1. read batch (+ centre district), then role + step check via the pure state machine,
 *     plus district scoping (a district officer acts only on their own district),
 *  2. for a district approval: has this officer already approved this round? -> 409,
 *     and count existing approvals to decide whether this one reaches quorum,
 *  3. FIRST WRITE = batch row: `UPDATE ... WHERE id = $1 AND version = $2`.
 *     0 rows -> a concurrent decision won -> 409, and nothing of ours is kept.
 *  4. record the approval (UNIQUE(batch_id, review_round, officer_id) is the DB backstop),
 *  5. write the audit row.
 *
 * Why the count from step 2 is safe even though it was read before the lock:
 * every approval bumps the batch version in the same transaction. If another
 * approval committed after we read, the version moved and step 3 fails.
 * So "version still matches" implies "the count we read is still the count".
 */
export const decideBatch = async (db: Db, actor: Actor, batchId: string, action: OfficerAction, reason?: string) =>
  db.transaction(async (tx) => {
    const [row] = await tx
      .select({ batch: batches, district: trainingCentres.district })
      .from(batches)
      .innerJoin(trainingCentres, eq(trainingCentres.id, batches.centreId))
      .where(eq(batches.id, batchId));
    if (!row) throw new HttpError(404, 'Batch not found');
    const { batch, district } = row;

    authorize(action, batch.status, actor.role);
    if (actor.role === 'DISTRICT_OFFICER' && actor.district !== district) {
      throw new HttpError(403, `Batch belongs to district ${district}, outside your jurisdiction`);
    }
    if (REASON_REQUIRED.has(action) && !reason?.trim()) throw new HttpError(400, `A reason is required to ${action}`);

    let approvalsIncludingThis = 0;
    if (action === 'DISTRICT_APPROVE') {
      const prior = await tx
        .select({ officerId: approvals.officerId })
        .from(approvals)
        .where(and(eq(approvals.batchId, batch.id), eq(approvals.reviewRound, batch.reviewRound), eq(approvals.step, 'DISTRICT')));
      if (prior.some((p) => p.officerId === actor.id)) {
        throw new HttpError(409, 'You have already approved this batch in this review round');
      }
      approvalsIncludingThis = prior.length + 1;
    }

    const to = nextStatus(action, approvalsIncludingThis);
    const [updated] = await tx
      .update(batches)
      .set({ status: to, version: sql`${batches.version} + 1`, updatedAt: new Date() })
      .where(and(eq(batches.id, batch.id), eq(batches.version, batch.version)))
      .returning();
    if (!updated) throw new HttpError(409, 'Batch was changed by someone else, reload and retry');

    if (action === 'DISTRICT_APPROVE' || action === 'STATE_APPROVE') {
      try {
        await tx.insert(approvals).values({
          batchId: batch.id,
          reviewRound: batch.reviewRound,
          step: action === 'DISTRICT_APPROVE' ? 'DISTRICT' : 'STATE',
          officerId: actor.id,
          officerRole: actor.role,
          ruleVersionId: batch.ruleVersionId!,
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, 'You have already approved this batch in this review round');
        throw err;
      }
    }

    await tx.insert(batchTransitions).values({
      batchId: batch.id,
      action,
      fromStatus: batch.status,
      toStatus: to,
      actorId: actor.id,
      actorRole: actor.role,
      reason: reason?.trim() || null,
      ruleVersionId: batch.ruleVersionId,
      batchVersion: updated.version,
    });

    // Final approval: certificates + their outbox events commit atomically with APPROVED.
    const issuance = to === 'APPROVED' ? await issueCertificates(tx, updated) : undefined;

    const [{ n }] = await tx
      .select({ n: count() })
      .from(approvals)
      .where(and(eq(approvals.batchId, batch.id), eq(approvals.reviewRound, batch.reviewRound), eq(approvals.step, 'DISTRICT')));
    return { batch: updated, districtApprovals: n, ...(issuance && { certificates: issuance }) };
  });
