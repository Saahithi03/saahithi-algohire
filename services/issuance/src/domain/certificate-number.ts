import { createHash } from 'node:crypto';

/**
 * Deterministic certificate number: the same (batch, candidate) always yields the
 * same number. A retried or replayed issuance therefore can't mint a second
 * number for the same person, and UNIQUE(certificate_number) catches any attempt.
 * 48 bits of SHA-256 keeps it short; the unique constraint is the backstop for
 * the (astronomically unlikely) collision.
 *
 *   SP-ELEC-3F9A0C12B7DE
 */
export const certificateNumber = (batchId: string, candidateRef: string, courseId: string) => {
  const digest = createHash('sha256').update(`${batchId}:${candidateRef}`).digest('hex').slice(0, 12);
  const course = courseId.replace(/^CRS-/, '');
  return `SP-${course}-${digest}`.toUpperCase();
};
