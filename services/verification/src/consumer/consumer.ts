import { setTimeout as sleep } from 'node:timers/promises';
import type { Redis } from 'ioredis';
import {
  DLQ_STREAM,
  EVENTS_STREAM,
  EventEnvelopeSchema,
  type Logger,
  runWithCorrelation,
} from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { project } from '../domain/projector.js';

export const GROUP = 'verification-projector';

type Entry = [id: string, fields: string[]];
type Options = {
  name: string; // stable per instance, so a restarted consumer finds its own pending messages
  minIdleMs: number; // how long before we steal a message another consumer never acked
  faultDelayMs: number; // FAULT INJECTION (tests only): sleep before each event to widen crash windows
  maxAttempts: number;
};

const fieldsToObject = (fields: string[]) => {
  const o: Record<string, string> = {};
  for (let i = 0; i < fields.length; i += 2) o[fields[i]!] = fields[i + 1]!;
  return o;
};

/**
 * Redis Streams consumer-group loop. Guarantees:
 *  - AT-LEAST-ONCE: a message is XACKed only AFTER its DB transaction committed.
 *    Crash before XACK -> it stays in the Pending Entries List and is redelivered.
 *  - EFFECTIVELY-ONCE effects: redeliveries hit processed_events and are no-ops.
 *  - RECOVERY, in priority order each loop:
 *      1. XAUTOCLAIM: take over messages a *dead* consumer left pending > minIdleMs,
 *      2. own pending ("0"): after our own restart or a transient failure,
 *      3. new messages (">"), blocking briefly.
 *  - POISON messages (unparseable, or failing maxAttempts times) go to the DLQ
 *    stream and are acked, so one bad event can't stall the whole projection.
 */
export const runConsumer = async (db: Db, redis: Redis, logger: Logger, opts: Options, signal: AbortSignal) => {
  try {
    // Start from the beginning of the stream the first time the group is created.
    await redis.xgroup('CREATE', EVENTS_STREAM, GROUP, '0', 'MKSTREAM');
    logger.info({ group: GROUP }, 'consumer group created');
  } catch (err) {
    if (!String((err as Error).message).includes('BUSYGROUP')) throw err;
  }

  const attempts = new Map<string, number>();
  let lastAutoclaim = 0;

  const deadLetter = async (id: string, fields: string[], reason: string) => {
    await redis.xadd(DLQ_STREAM, '*', 'source_id', id, 'reason', reason, ...fields);
    await redis.xack(EVENTS_STREAM, GROUP, id);
    attempts.delete(id);
    logger.error({ stream_id: id, reason }, 'event dead-lettered');
  };

  /** Process entries strictly in order. Returns false if one failed (stop; retry later to keep order). */
  const handle = async (entries: Entry[]) => {
    for (const [id, fields] of entries) {
      if (signal.aborted) return false;
      const raw = fieldsToObject(fields).event;
      let event;
      try {
        event = EventEnvelopeSchema.parse(JSON.parse(raw ?? ''));
      } catch (err) {
        await deadLetter(id, fields, `unparseable: ${(err as Error).message.slice(0, 200)}`);
        continue;
      }

      if (opts.faultDelayMs) await sleep(opts.faultDelayMs);

      try {
        const outcome = await runWithCorrelation(event.correlation_id, () => project(db, event, id));
        await redis.xack(EVENTS_STREAM, GROUP, id); // only after the DB commit
        attempts.delete(id);
        runWithCorrelation(event.correlation_id, () =>
          logger.info({ event_id: event.event_id, type: event.type, stream_id: id, outcome }, 'event processed'),
        );
      } catch (err) {
        const n = (attempts.get(id) ?? 0) + 1;
        attempts.set(id, n);
        logger.warn({ err, stream_id: id, attempt: n }, 'event failed');
        if (n >= opts.maxAttempts) await deadLetter(id, fields, `failed ${n} times: ${(err as Error).message.slice(0, 200)}`);
        return false;
      }
    }
    return true;
  };

  while (!signal.aborted) {
    try {
      if (Date.now() - lastAutoclaim > opts.minIdleMs) {
        lastAutoclaim = Date.now();
        const [, claimed] = (await redis.xautoclaim(EVENTS_STREAM, GROUP, opts.name, opts.minIdleMs, '0-0', 'COUNT', 100)) as [
          string,
          Entry[],
        ];
        if (claimed.length) {
          logger.warn({ count: claimed.length }, 'reclaimed messages from a dead consumer');
          await handle(claimed.filter(Boolean));
        }
      }

      const mine = (await redis.xreadgroup('GROUP', GROUP, opts.name, 'COUNT', 100, 'STREAMS', EVENTS_STREAM, '0')) as
        | [string, Entry[]][]
        | null;
      const pending = mine?.[0]?.[1] ?? [];
      if (pending.length) {
        if (!(await handle(pending))) await sleep(500); // back off before retrying a failure
        continue;
      }

      const fresh = (await redis.xreadgroup(
        'GROUP', GROUP, opts.name, 'COUNT', 100, 'BLOCK', 1000, 'STREAMS', EVENTS_STREAM, '>',
      )) as [string, Entry[]][] | null;
      if (fresh?.[0]?.[1]?.length) await handle(fresh[0][1]);
    } catch (err) {
      logger.error({ err }, 'consumer loop error; retrying');
      await sleep(1000);
    }
  }
};
