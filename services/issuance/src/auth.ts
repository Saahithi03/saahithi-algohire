import { eq } from 'drizzle-orm';
import type { RequestHandler } from 'express';
import { HttpError } from '@skillpass/shared';
import type { Db } from './db/client.js';
import { users } from './db/schema.js';

/**
 * Issuance owns the user directory, so it checks the stub headers against it:
 * the user must exist and the claimed role must be the stored role. This keeps
 * "role + step check" meaningful even with stubbed auth.
 */
export const verifyActor =
  (db: Db): RequestHandler =>
  async (req, _res, next) => {
    const actor = req.actor;
    if (!actor) throw new HttpError(401, 'Not authenticated');
    const [user] = await db.select().from(users).where(eq(users.id, actor.id));
    if (!user || user.role !== actor.role) throw new HttpError(401, 'Unknown user or role mismatch');
    req.actor = { ...actor, centreId: user.centreId, district: user.district };
    next();
  };
