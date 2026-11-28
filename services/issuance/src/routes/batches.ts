import { asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError, requireRole } from '@skillpass/shared';
import type { Db } from '../db/client.js';
import { approvals, BATCH_STATUSES, batchTransitions, batches, candidates, certificates, courses } from '../db/schema.js';
import { getBatchSummary, listBatches } from '../domain/batch-queries.js';
import { findRuleById } from '../domain/rules-repo.js';
import { extractRows, validateRows } from '../domain/candidate-upload.js';
import { decideBatch } from '../domain/decide-batch.js';
import { submitBatch } from '../domain/submit-batch.js';
import { loadEditableBatch, replaceCandidates } from '../domain/upload-candidates.js';

const CreateBatchSchema = z.object({
  courseId: z.string().min(1),
  name: z.string().trim().min(1).max(200),
});

const BatchId = z.string().uuid();

const ReasonSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required') });

const StatusFilter = z
  .string()
  .optional()
  .transform((s) => (s ? s.split(',').map((x) => x.trim()) : undefined))
  .pipe(z.array(z.enum(BATCH_STATUSES)).optional());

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

  /** Batches the caller may see (by jurisdiction), optionally filtered: ?status=SUBMITTED,DISTRICT_REVIEW */
  r.get('/batches', async (req, res) => {
    const statuses = StatusFilter.parse(req.query.status);
    res.json({ batches: await listBatches(db, req.actor!, statuses) });
  });

  r.get('/batches/:id', async (req, res) => {
    const id = batchIdParam(req.params.id);
    const batch = await getBatchSummary(db, req.actor!, id);
    if (!batch) throw new HttpError(404, 'Batch not found');
    const rows = await db
      .select({ candidate: candidates, certificateNumber: certificates.certificateNumber, certificateStatus: certificates.status })
      .from(candidates)
      .leftJoin(certificates, eq(certificates.candidateId, candidates.id))
      .where(eq(candidates.batchId, id))
      .orderBy(asc(candidates.candidateRef));
    const rule = batch.ruleVersionId ? await findRuleById(db, batch.ruleVersionId) : undefined;
    res.json({
      ...batch,
      rule: rule ?? null,
      candidates: rows.map((r) => ({ ...r.candidate, certificateNumber: r.certificateNumber, certificateStatus: r.certificateStatus })),
    });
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

  /** Approve at whatever step the caller's role owns: district officers -> district step, state -> final. */
  r.post('/batches/:id/approve', requireRole('DISTRICT_OFFICER', 'STATE_OFFICER'), async (req, res) => {
    const action = req.actor!.role === 'STATE_OFFICER' ? 'STATE_APPROVE' : 'DISTRICT_APPROVE';
    res.json(await decideBatch(db, req.actor!, batchIdParam(req.params.id), action));
  });

  r.post('/batches/:id/reject', requireRole('DISTRICT_OFFICER', 'STATE_OFFICER'), async (req, res) => {
    const { reason } = ReasonSchema.parse(req.body ?? {});
    res.json(await decideBatch(db, req.actor!, batchIdParam(req.params.id), 'REJECT', reason));
  });

  r.post('/batches/:id/send-back', requireRole('DISTRICT_OFFICER', 'STATE_OFFICER'), async (req, res) => {
    const { reason } = ReasonSchema.parse(req.body ?? {});
    res.json(await decideBatch(db, req.actor!, batchIdParam(req.params.id), 'SEND_BACK', reason));
  });

  /** Full decision trail: every action with actor, role, time, reason and rule version. */
  r.get('/batches/:id/history', async (req, res) => {
    const id = batchIdParam(req.params.id);
    const [batch] = await db.select().from(batches).where(eq(batches.id, id));
    const actor = req.actor!;
    if (!batch || (actor.role === 'CENTRE' && batch.centreId !== actor.centreId)) {
      throw new HttpError(404, 'Batch not found');
    }
    const transitions = await db
      .select()
      .from(batchTransitions)
      .where(eq(batchTransitions.batchId, id))
      .orderBy(asc(batchTransitions.at), asc(batchTransitions.batchVersion));
    const approvalRows = await db.select().from(approvals).where(eq(approvals.batchId, id)).orderBy(asc(approvals.decidedAt));
    res.json({ batchId: id, status: batch.status, transitions, approvals: approvalRows });
  });

  return r;
};
