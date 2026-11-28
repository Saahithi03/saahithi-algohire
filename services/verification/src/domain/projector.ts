import { sql } from 'drizzle-orm';
import { CertificateSnapshotSchema, EVENT_TYPES, type EventEnvelope } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { processedEvents } from '../db/schema.js';
import { maskName } from './mask.js';

export type Outcome = 'applied' | 'stale' | 'duplicate' | 'ignored';

/**
 * Apply one event to the read model. ONE transaction:
 *   1. INSERT event_id into processed_events (ON CONFLICT DO NOTHING).
 *      Nothing inserted -> we've seen this event before -> 'duplicate', no-op.
 *   2. Upsert the certificate, but only if this event's aggregate_version is
 *      NEWER than what we hold -> otherwise 'stale', no-op.
 * Because both happen in one transaction, a crash anywhere leaves either both
 * or neither — the event is then simply redelivered and handled correctly.
 */
export const project = (db: Db, event: EventEnvelope, streamId: string): Promise<Outcome> =>
  db.transaction(async (tx) => {
    const recordAs = async (outcome: Outcome) => {
      await tx.execute(sql`UPDATE processed_events SET outcome = ${outcome} WHERE event_id = ${event.event_id}`);
      return outcome;
    };

    const claimed = await tx
      .insert(processedEvents)
      .values({ eventId: event.event_id, type: event.type, streamId, correlationId: event.correlation_id, outcome: 'pending' })
      .onConflictDoNothing()
      .returning({ eventId: processedEvents.eventId });
    if (claimed.length === 0) return 'duplicate';

    switch (event.type) {
      case EVENT_TYPES.CertificateIssued:
      case EVENT_TYPES.CertificateCancelled: {
        const c = CertificateSnapshotSchema.parse(event.payload);
        const result = await tx.execute(sql`
          INSERT INTO certificates (certificate_id, certificate_number, status, course_id, course_name,
                                    holder_name_masked, issued_at, cancelled_at, aggregate_version, updated_at)
          VALUES (${c.certificate_id}, ${c.certificate_number}, ${c.status}, ${c.course_id}, ${c.course_name},
                  ${maskName(c.holder_name)}, ${c.issued_at}, ${c.cancelled_at}, ${event.aggregate_version}, now())
          ON CONFLICT (certificate_id) DO UPDATE SET
            status = EXCLUDED.status,
            course_name = EXCLUDED.course_name,
            holder_name_masked = EXCLUDED.holder_name_masked,
            cancelled_at = EXCLUDED.cancelled_at,
            aggregate_version = EXCLUDED.aggregate_version,
            updated_at = now()
          WHERE certificates.aggregate_version < EXCLUDED.aggregate_version`);
        return recordAs(result.rowCount ? 'applied' : 'stale');
      }
      default:
        // Unknown types are recorded and skipped, so new event types never wedge this consumer.
        return recordAs('ignored');
    }
  });
