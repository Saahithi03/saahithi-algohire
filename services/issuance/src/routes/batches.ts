import { asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError, requireRole } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { batches, candidates, courses } from '../db/schema.js';
import { submitBatch } from '../domain/submit-batch.js';

const CreateBatchSchema = z.object({
  courseId: z.string().min(1),
  name: z.string().trim().min(1).max(200),
});

const BatchId = z.string().uuid();

/** Parse :id; a malformed id is simply "not found". */
const batchIdParam = (raw: unknown) => {
  const parsed = BatchId.safeParse(raw);
  if (!parsed.success) throw new HttpError(404, 'Batch not found');
  return parsed.data;
};

export const batchesRouter = (db: Db) => {
  const r = Router();

  r.post('/batches', requireRole('CENTRE'), async (req, res) => {
    const body = CreateBatchSchema.parse(req.body);
    const [course] = await db.select().from(courses).where(eq(courses.id, body.courseId));
    if (!course) throw new HttpError(422, `Unknown course ${body.courseId}`);
    const [batch] = await db
      .insert(batches)
      .values({ centreId: req.actor!.centreId!, courseId: body.courseId, name: body.name, createdBy: req.actor!.id })
      .returning();
    res.status(201).json(batch);
  });

  r.get('/batches/:id', async (req, res) => {
    const id = batchIdParam(req.params.id);
    const [batch] = await db.select().from(batches).where(eq(batches.id, id));
    const actor = req.actor!;
    if (!batch || (actor.role === 'CENTRE' && batch.centreId !== actor.centreId)) {
      throw new HttpError(404, 'Batch not found');
    }
    const rows = await db
      .select()
      .from(candidates)
      .where(eq(candidates.batchId, id))
      .orderBy(asc(candidates.candidateRef));
    res.json({ ...batch, candidates: rows });
  });

  r.post('/batches/:id/submit', requireRole('CENTRE'), async (req, res) => {
    res.json(await submitBatch(db, req.actor!, batchIdParam(req.params.id)));
  });

  return r;
};
