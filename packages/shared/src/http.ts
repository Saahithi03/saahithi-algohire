import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { runWithCorrelation } from './context.js';
import type { Logger } from './logger.js';
import { type Actor, type Role, RoleSchema } from './roles.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: Actor;
      correlationId?: string;
    }
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

const CORRELATION_RE = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * Accept the caller's X-Correlation-Id (if well-formed) or mint one, echo it back,
 * and run the rest of the request inside that correlation context.
 */
export const correlation =
  (logger: Logger): RequestHandler =>
  (req, res, next) => {
    const incoming = req.header('x-correlation-id');
    const id = incoming && CORRELATION_RE.test(incoming) ? incoming : randomUUID();
    req.correlationId = id;
    res.setHeader('x-correlation-id', id);
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      logger.info(
        { correlation_id: id, method: req.method, path: req.path, status: res.statusCode, ms },
        'request',
      );
    });
    runWithCorrelation(id, () => next());
  };

/**
 * AUTH STUB — stands in for real auth (JWT/OIDC). Reads X-User-Id + X-Role.
 * Services that own a user directory should additionally verify the pair
 * (issuance does, see verifyActor) so a caller can't simply claim a role.
 */
export const authStub = (): RequestHandler => (req, _res, next) => {
  const id = req.header('x-user-id');
  const role = req.header('x-role');
  if (!id || !role) throw new HttpError(401, 'Missing X-User-Id / X-Role headers');
  const parsed = RoleSchema.safeParse(role);
  if (!parsed.success) throw new HttpError(401, `Unknown role "${role}"`);
  req.actor = { id, role: parsed.data };
  next();
};

export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.actor) throw new HttpError(401, 'Not authenticated');
    if (!roles.includes(req.actor.role)) {
      throw new HttpError(403, `Role ${req.actor.role} may not perform this action`);
    }
    next();
  };

export const errorHandler =
  (logger: Logger): ErrorRequestHandler =>
  (err, req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({ error: 'Invalid request', details: err.issues });
      return;
    }
    logger.error({ err, correlation_id: req.correlationId }, 'unhandled error');
    res.status(500).json({ error: 'Internal error' });
  };
