import { z } from 'zod';

/** Single Redis Stream carrying all domain events. */
export const EVENTS_STREAM = 'events';

/**
 * Envelope every event carries (rule 9). Payloads are typed per event `type`
 * and added as the features that emit them are built.
 */
export const EventEnvelopeSchema = z.object({
  event_id: z.string().uuid(),
  type: z.string(),
  aggregate_id: z.string(),
  aggregate_version: z.number().int().nonnegative(),
  occurred_at: z.string().datetime(),
  correlation_id: z.string(),
  payload: z.unknown(),
});
export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;
