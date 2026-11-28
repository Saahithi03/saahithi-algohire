import { z } from 'zod';

/**
 * Single Redis Stream carrying all domain events. It is never trimmed: it is the
 * event log the verification read model can be rebuilt from (Feature 7).
 */
export const EVENTS_STREAM = 'events';
/** Messages a consumer could not parse or kept failing on, parked for a human. */
export const DLQ_STREAM = 'events:dlq';

/** Envelope every event carries (rule 9). */
export const EventEnvelopeSchema = z.object({
  event_id: z.string().uuid(),
  type: z.string(),
  aggregate_id: z.string(),
  aggregate_version: z.number().int().nonnegative(),
  occurred_at: z.string().datetime({ offset: true }),
  correlation_id: z.string(),
  payload: z.unknown(),
});
export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;

export const EVENT_TYPES = {
  CertificateIssued: 'CertificateIssued',
  CertificateCancelled: 'CertificateCancelled',
} as const;

/**
 * Certificate events are STATE-CARRYING: each one holds the full certificate
 * snapshot at `aggregate_version`. A consumer can therefore apply any event as an
 * upsert guarded by version, and out-of-order delivery can never lose data
 * (a late "issued" after a "cancelled" is simply ignored as stale).
 *
 * The payload contains personal data (name, phone) because downstream services
 * need it (notification sends to the phone). Each consumer stores only what it
 * needs — verification keeps a masked name and nothing else personal.
 */
export const CertificateSnapshotSchema = z.object({
  certificate_id: z.string().uuid(),
  certificate_number: z.string(),
  status: z.enum(['VALID', 'CANCELLED']),
  course_id: z.string(),
  course_name: z.string(),
  candidate_ref: z.string(),
  holder_name: z.string(),
  phone: z.string(),
  batch_id: z.string().uuid(),
  centre_id: z.string(),
  issued_at: z.string().datetime({ offset: true }),
  cancelled_at: z.string().datetime({ offset: true }).nullable(),
  cancel_reason: z.string().nullable(),
});
export type CertificateSnapshot = z.infer<typeof CertificateSnapshotSchema>;
