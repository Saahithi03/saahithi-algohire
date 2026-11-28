import { Redis } from 'ioredis';
import { z } from 'zod';
import { createLogger, loadEnv } from '@skillpass/shared';
import { createDb } from '../db/client.js';
import { runConsumer } from './consumer.js';

/**
 * Separate process (own container) from the verification API: the projector can
 * crash, be killed or lag without the public verify endpoint going down, and
 * vice versa. Migrations are owned by the API process (compose starts this after it).
 */
const env = loadEnv(
  z.object({
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    CONSUMER_NAME: z.string().min(1),
    CONSUMER_MIN_IDLE_MS: z.coerce.number().int().positive().default(5000),
    CONSUMER_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
    FAULT_DELAY_PER_EVENT_MS: z.coerce.number().int().nonnegative().default(0),
  }),
);
const logger = createLogger('verification-consumer');

const { pool, db } = createDb(env.DATABASE_URL);
// Blocking reads need their own connection.
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis error'));

const abort = new AbortController();
const shutdown = (signal: string) => {
  logger.info({ signal }, 'shutting down after current event');
  abort.abort();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

logger.info({ name: env.CONSUMER_NAME, faultDelayMs: env.FAULT_DELAY_PER_EVENT_MS }, 'consumer starting');
await runConsumer(
  db,
  redis,
  logger,
  {
    name: env.CONSUMER_NAME,
    minIdleMs: env.CONSUMER_MIN_IDLE_MS,
    faultDelayMs: env.FAULT_DELAY_PER_EVENT_MS,
    maxAttempts: env.CONSUMER_MAX_ATTEMPTS,
  },
  abort.signal,
);
await Promise.allSettled([pool.end(), redis.quit()]);
process.exit(0);
