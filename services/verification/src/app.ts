import express from 'express';
import type { Redis } from 'ioredis';
import { sql } from 'drizzle-orm';
import { correlation, errorHandler, type Logger } from '@skillpass/shared';
import type { Db } from './db/client.js';
import { verifyRouter } from './routes/verify.js';

export type Deps = { db: Db; redis: Redis; logger: Logger };

export const createApp = ({ db, redis, logger }: Deps) => {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(correlation(logger));

  app.get('/health', async (_req, res) => {
    const checks = { db: false, redis: false };
    try {
      await db.execute(sql`select 1`);
      checks.db = true;
    } catch {}
    try {
      checks.redis = (await redis.ping()) === 'PONG';
    } catch {}
    const ok = checks.db && checks.redis;
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', service: 'verification', checks });
  });

  app.use(verifyRouter(db));

  app.use(errorHandler(logger));
  return app;
};
