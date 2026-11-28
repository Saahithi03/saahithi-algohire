import { Redis } from 'ioredis';
import { BaseEnvSchema, createLogger, loadEnv } from '@skillpass/shared';
import { createApp } from './app.js';
import { createDb, runMigrations } from './db/client.js';
import { seed } from './db/seed.js';

const logger = createLogger('verification');
const env = loadEnv(BaseEnvSchema);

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
  logger.info({ port: env.PORT }, 'verification listening'),
);

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  server.close();
  await Promise.allSettled([pool.end(), redis.quit()]);
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
