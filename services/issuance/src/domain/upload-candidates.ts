import { and, eq, inArray, sql } from 'drizzle-orm';
import { type Actor, HttpError, isUniqueViolation } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { batches, candidates } from '../db/schema.js';
import type { CandidateRow } from './candidate-upload.js';

const EDITABLE = ['DRAFT', 'SENT_BACK'] as const;
const CHUNK = 1000; // 7 params/row -> 7k params per INSERT, well under Postgres' 65k limit

/** Ownership + step check, done before validation so callers get 404/403 before 422. */
export const loadEditableBatch = async (db: Db, actor: Actor, batchId: string) => {
  const [batch] = await db.select().from(batches).where(eq(batches.id, batchId));
  if (!batch || batch.centreId !== actor.centreId) throw new HttpError(404, 'Batch not found');
  if (!(EDITABLE as readonly string[]).includes(batch.status)) {
    throw new HttpError(403, `Candidates cannot be changed while the batch is ${batch.status}`);
  }
  return batch;
};

/**
 * Replace the batch's candidate list with `rows` in ONE transaction.
 * Replace (not append) makes a retried or corrected upload idempotent:
 * uploading the same file twice gives the same result as uploading it once.
 *
 * The batch row is bumped first with an optimistic-lock check. That takes the
 * row lock early, so a concurrent submit or upload on the same batch loses with
 * 409 rather than evaluating a half-replaced candidate list.
 */
export const replaceCandidates = async (db: Db, batchId: string, expectedVersion: number, rows: CandidateRow[]) =>
  db.transaction(async (tx) => {
    const [bumped] = await tx
      .update(batches)
      .set({ version: sql`${batches.version} + 1`, updatedAt: new Date() })
      .where(
        and(eq(batches.id, batchId), eq(batches.version, expectedVersion), inArray(batches.status, [...EDITABLE])),
      )
      .returning({ version: batches.version });
    if (!bumped) throw new HttpError(409, 'Batch was changed by someone else, reload and retry');

    await tx.delete(candidates).where(eq(candidates.batchId, batchId));

    try {
      for (let i = 0; i < rows.length; i += CHUNK) {
        await tx.insert(candidates).values(
          rows.slice(i, i + CHUNK).map((r) => ({
            batchId,
            candidateRef: r.candidate_ref,
            fullName: r.full_name,
            phone: r.phone,
            attendancePct: r.attendance_pct,
            marks: r.marks,
            practicalPassed: r.practical_passed,
          })),
        );
      }
    } catch (err) {
      // Validation already dedupes; the constraint is the backstop.
      if (isUniqueViolation(err)) throw new HttpError(422, 'Duplicate candidate_ref in upload');
      throw err;
    }

    return { batchId, inserted: rows.length, batchVersion: bumped.version };
  });
