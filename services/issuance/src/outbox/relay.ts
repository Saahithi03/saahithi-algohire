import { setTimeout as sleep } from 'node:timers/promises';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import { EVENTS_STREAM, type EventEnvelope, type Logger } from '@skillpass/shared';

type OutboxRow = {
  id: string;
  event_id: string;
  type: string;
  aggregate_id: string;
  aggregate_version: number;
  occurred_at: Date;
  correlation_id: string;
  payload: unknown;
};

/**
 * Outbox relay: moves committed outbox rows onto the Redis Stream.
 *
 * One tick, in one DB transaction:
 *   SELECT oldest unpublished rows FOR UPDATE SKIP LOCKED   (several relays can run safely)
 *   XADD each to the stream (pipelined)
 *   UPDATE outbox SET published_at = now()
 *   COMMIT
 *
 * Delivery is AT-LEAST-ONCE by design: if we crash after XADD but before COMMIT,
 * the rows stay unpublished and are XADDed again next time. That's why every
 * consumer dedupes on event_id. The opposite failure — an event lost — can't
 * happen: a row is only marked published after Redis acknowledged the XADD.
 */
export const publishBatch = async (pool: pg.Pool, redis: Redis, logger: Logger, limit = 200) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<OutboxRow>(
      `SELECT id, event_id, type, aggregate_id, aggregate_version, occurred_at, correlation_id, payload
         FROM outbox WHERE published_at IS NULL
        ORDER BY id LIMIT $1
          FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    if (rows.length === 0) {
      await client.query('COMMIT');
      return 0;
    }

    const pipe = redis.pipeline();
    for (const r of rows) {
      const envelope: EventEnvelope = {
        event_id: r.event_id,
        type: r.type,
        aggregate_id: r.aggregate_id,
        aggregate_version: r.aggregate_version,
        occurred_at: r.occurred_at.toISOString(),
        correlation_id: r.correlation_id,
        payload: r.payload,
      };
      pipe.xadd(EVENTS_STREAM, '*', 'event_id', r.event_id, 'type', r.type, 'event', JSON.stringify(envelope));
    }
    const results = (await pipe.exec()) ?? [];
    const failed = results.find(([err]) => err);
    if (failed) throw failed[0];

    await client.query(`UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])`, [rows.map((r) => r.id)]);
    await client.query('COMMIT');
    for (const r of rows) {
      logger.info({ correlation_id: r.correlation_id, event_id: r.event_id, type: r.type }, 'event published');
    }
    return rows.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

export const startRelay = (pool: pg.Pool, redis: Redis, logger: Logger, intervalMs: number) => {
  let running = true;
  const done = (async () => {
    while (running) {
      try {
        const n = await publishBatch(pool, redis, logger);
        if (n > 0) continue; // more may be waiting: drain without sleeping
      } catch (err) {
        logger.error({ err }, 'relay tick failed; will retry');
      }
      await sleep(intervalMs);
    }
  })();
  return async () => {
    running = false;
    await done;
  };
};
