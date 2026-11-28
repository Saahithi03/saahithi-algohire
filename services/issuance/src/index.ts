import { Redis } from 'ioredis';
import { z } from 'zod';
import { BaseEnvSchema, createLogger, loadEnv } from '@skillpass/shared';
import { createApp } from './app.js';
import { createDb, runMigrations } from './db/client.js';
import { seed } from './db/seed.js';
import { startRelay } from './outbox/relay.js';

const logger = createLogger('issuance');
const env = loadEnv(
  BaseEnvSchema.extend({
    RELAY_INTERVAL_MS: z.coerce.number().int().positive().default(200),
  }),
);

const { pool, db } = createDb(env.DATABASE_URL);
await runMigrations(db);
logger.info('migrations applied');
if (env.SEED_ON_START) {
  await seed(db);
  logger.info('seed applied');
}

const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis error'));

const server = createApp({ db, redis, logger }).listen(env.PORT, () =>
  logger.info({ port: env.PORT }, 'issuance listening'),
);

// The relay runs in the issuance process: it only reads issuance's own outbox.
// If Redis is down, approvals still commit; events wait in the outbox until it's back.
const stopRelay = startRelay(pool, redis, logger, env.RELAY_INTERVAL_MS);

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  server.close();
  await stopRelay();
  await Promise.allSettled([pool.end(), redis.quit()]);
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
