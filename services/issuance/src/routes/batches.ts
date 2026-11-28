import { asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError, requireRole } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { batches, candidates, courses } from '../db/schema.js';
import { extractRows, validateRows } from '../domain/candidate-upload.js';
import { submitBatch } from '../domain/submit-batch.js';
import { loadEditableBatch, replaceCandidates } from '../domain/upload-candidates.js';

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

  /**
   * All-or-nothing upload: parse + validate EVERY row first; any error -> 422 with
   * all errors and no DB write. Only a fully valid file reaches the transaction.
   */
  r.post('/batches/:id/candidates', requireRole('CENTRE'), async (req, res) => {
    const batch = await loadEditableBatch(db, req.actor!, batchIdParam(req.params.id));

    const extracted = extractRows(req.header('content-type'), req.body);
    const validated = 'errors' in extracted ? { ok: false as const, errors: extracted.errors } : validateRows(extracted.rows);
    if (!validated.ok) {
      res.status(422).json({ error: 'Upload rejected, nothing was saved', errors: validated.errors });
      return;
    }

    res.status(201).json(await replaceCandidates(db, batch.id, batch.version, validated.rows));
  });

  r.post('/batches/:id/submit', requireRole('CENTRE'), async (req, res) => {
    res.json(await submitBatch(db, req.actor!, batchIdParam(req.params.id)));
  });

  return r;
};
