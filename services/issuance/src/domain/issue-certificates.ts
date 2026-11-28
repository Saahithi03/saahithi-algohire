import { and, eq, inArray } from 'drizzle-orm';
import { type CertificateSnapshot, EVENT_TYPES, getCorrelationId } from '@skillpass/shared';
import type { Tx } from '../db/client.js';
import { batches, candidates, certificates, courses, outbox } from '../db/schema.js';
import { certificateNumber } from './certificate-number.js';

const CHUNK = 500;
const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));

type Batch = typeof batches.$inferSelect;
type Certificate = typeof certificates.$inferSelect;
type Candidate = typeof candidates.$inferSelect;

export const toSnapshot = (cert: Certificate, cand: Pick<Candidate, 'fullName' | 'phone'>, courseName: string, centreId: string): CertificateSnapshot => ({
  certificate_id: cert.id,
  certificate_number: cert.certificateNumber,
  status: cert.status,
  course_id: cert.courseId,
  course_name: courseName,
  candidate_ref: cert.candidateRef,
  holder_name: cand.fullName,
  phone: cand.phone,
  batch_id: cert.batchId,
  centre_id: centreId,
  issued_at: cert.issuedAt.toISOString(),
  cancelled_at: cert.cancelledAt?.toISOString() ?? null,
  cancel_reason: cert.cancelReason ?? null,
});

/**
 * Runs INSIDE the final-approval transaction (called from decideBatch), so the
 * batch becoming APPROVED, its certificates, and their CertificateIssued outbox
 * rows all commit together or not at all.
 *
 * A qualified candidate who already holds a VALID certificate for this course
 * (from another batch) is skipped with a note rather than failing the whole
 * approval. The partial unique index decides the race: if two batches with the
 * same person are approved concurrently, the second insert waits on the index,
 * then ON CONFLICT DO NOTHING skips it.
 */
export const issueCertificates = async (tx: Tx, batch: Batch) => {
  const qualified = await tx
    .select()
    .from(candidates)
    .where(and(eq(candidates.batchId, batch.id), eq(candidates.qualified, true)));
  if (qualified.length === 0) return { issued: 0, skipped: [] as string[] };

  const [course] = await tx.select().from(courses).where(eq(courses.id, batch.courseId));
  const byId = new Map(qualified.map((c) => [c.id, c]));

  const inserted: Certificate[] = [];
  for (const part of chunks(qualified)) {
    inserted.push(
      ...(await tx
        .insert(certificates)
        .values(
          part.map((c) => ({
            certificateNumber: certificateNumber(batch.id, c.candidateRef, batch.courseId),
            batchId: batch.id,
            candidateId: c.id,
            candidateRef: c.candidateRef,
            courseId: batch.courseId,
          })),
        )
        .onConflictDoNothing()
        .returning()),
    );
  }

  const issuedIds = new Set(inserted.map((c) => c.candidateId));
  const skipped = qualified.filter((c) => !issuedIds.has(c.id));
  if (skipped.length) {
    await tx
      .update(candidates)
      .set({ issuanceNote: 'Already holds a valid certificate for this course; none issued' })
      .where(inArray(candidates.id, skipped.map((c) => c.id)));
  }

  const correlationId = getCorrelationId() ?? 'system';
  for (const part of chunks(inserted)) {
    await tx.insert(outbox).values(
      part.map((cert) => ({
        type: EVENT_TYPES.CertificateIssued,
        aggregateType: 'Certificate',
        aggregateId: cert.id,
        aggregateVersion: cert.version,
        payload: toSnapshot(cert, byId.get(cert.candidateId)!, course.name, batch.centreId),
        correlationId,
      })),
    );
  }

  return { issued: inserted.length, skipped: skipped.map((c) => c.candidateRef) };
};
