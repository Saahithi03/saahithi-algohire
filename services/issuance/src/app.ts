import express from 'express';
import type { Redis } from 'ioredis';
import { sql } from 'drizzle-orm';
import { authStub, correlation, errorHandler, type Logger } from '@skillpass/shared';
import { verifyActor } from './auth.js';
import type { Db } from './db/client.js';
import { batchesRouter } from './routes/batches.js';
import { rulesRouter } from './routes/rules.js';

export type Deps = { db: Db; redis: Redis; logger: Logger };

export const createApp = ({ db, redis, logger }: Deps) => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(express.text({ type: 'text/csv', limit: '5mb' }));
  app.use(correlation(logger));

  // Unauthenticated liveness/readiness.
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
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', service: 'issuance', checks });
  });

  // Everything below requires the (stub) auth headers.
  const authed = express.Router();
  authed.use(authStub(), verifyActor(db));
  authed.get('/me', (req, res) => {
    res.json({ actor: req.actor });
  });
  authed.use(rulesRouter(db));
  authed.use(batchesRouter(db));
  app.use(authed);

  app.use(errorHandler(logger));
  return app;
};
