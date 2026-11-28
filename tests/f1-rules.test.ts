import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { evaluate } from '../services/issuance/src/domain/qualification.js';
import { adminPool, as, issuance } from './helpers.js';

const STATE = as('state-officer-1', 'STATE_OFFICER');
const CENTRE = as('centre-admin-1', 'CENTRE');
const OTHER_CENTRE = as('centre-admin-2', 'CENTRE');
const DISTRICT = as('district-officer-1', 'DISTRICT_OFFICER');

describe('Feature 1 — evaluate() is a pure qualification function', () => {
  const rule = { minAttendance: 75, minMarks: 40, practicalRequired: true };

  it('qualifies exactly at the thresholds', () => {
    expect(evaluate({ attendancePct: 75, marks: 40, practicalPassed: true }, rule)).toEqual({
      qualified: true,
      reasons: [],
    });
  });

  it('gives one reason per failed criterion', () => {
    const r = evaluate({ attendancePct: 74, marks: 39, practicalPassed: false }, rule);
    expect(r.qualified).toBe(false);
    expect(r.reasons).toEqual([
      'Attendance 74% is below the required 75%',
      'Marks 39 are below the pass mark 40',
      'Practical assessment is required but was not passed',
    ]);
  });

  it('ignores the practical when the rule does not require it', () => {
    const r = evaluate({ attendancePct: 90, marks: 90, practicalPassed: false }, { ...rule, practicalRequired: false });
    expect(r).toEqual({ qualified: true, reasons: [] });
  });
});

describe('Feature 1 — versioned course rules (against the stack)', () => {
  const db = adminPool('issuance');
  // Each run uses its own course so rule versions from other runs/tests can't interfere.
  const courseId = `CRS-T-${randomUUID().slice(0, 8)}`;

  const addRule = (body: Record<string, unknown>, headers = STATE) =>
    issuance().post(`/courses/${courseId}/rules`).set(headers).send({ reason: 'test', ...body });

  /** Test fixture: insert candidates directly. Feature 2 replaces this with the upload API. */
  const addCandidates = async (batchId: string, rows: { ref: string; attendance: number; marks: number; practical: boolean }[]) => {
    for (const r of rows) {
      await db.query(
        `insert into candidates (batch_id, candidate_ref, full_name, phone, attendance_pct, marks, practical_passed)
         values ($1, $2, $3, '+910000000000', $4, $5, $6)`,
        [batchId, r.ref, `Candidate ${r.ref}`, r.attendance, r.marks, r.practical],
      );
    }
  };

  const newBatch = async () => {
    const res = await issuance().post('/batches').set(CENTRE).send({ courseId, name: 'Test batch' });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  // Same person, same scores in every batch: marks 45 passes at pass-mark 40, fails at 50.
  const SCORES = [{ ref: 'CAND-1', attendance: 80, marks: 45, practical: true }];

  beforeAll(async () => {
    await db.query(`insert into courses (id, name) values ($1, 'Test course')`, [courseId]);
    expect((await addRule({ minAttendance: 75, minMarks: 40, practicalRequired: true })).status).toBe(201);
  });
  afterAll(() => db.end());

  it('only a state officer can change a rule, and a reason is required', async () => {
    expect((await addRule({ minAttendance: 1, minMarks: 1, practicalRequired: false }, DISTRICT)).status).toBe(403);
    expect((await addRule({ minAttendance: 1, minMarks: 1, practicalRequired: false }, CENTRE)).status).toBe(403);
    const noReason = await issuance()
      .post(`/courses/${courseId}/rules`)
      .set(STATE)
      .send({ minAttendance: 1, minMarks: 1, practicalRequired: false, reason: '' });
    expect(noReason.status).toBe(400);
  });

  it('rule versions are append-only, enforced by the database', async () => {
    await expect(db.query(`update course_rule_versions set min_marks = 0 where course_id = $1`, [courseId])).rejects.toThrow(
      /append-only/,
    );
    await expect(db.query(`delete from course_rule_versions where course_id = $1`, [courseId])).rejects.toThrow(/append-only/);
  });

  it('a pass-mark change leaves decided batches on the old version; new batches use the new one', async () => {
    // Batch A is submitted under v1 (pass mark 40).
    const batchA = await newBatch();
    await addCandidates(batchA, SCORES);
    const submitA = await issuance().post(`/batches/${batchA}/submit`).set(CENTRE);
    expect(submitA.status).toBe(200);
    expect(submitA.body.ruleVersion.version).toBe(1);
    expect(submitA.body.summary).toEqual({ total: 1, qualified: 1, notQualified: 0 });

    // State office raises the pass mark: a NEW version, v2.
    const v2 = await addRule({ minAttendance: 75, minMarks: 50, practicalRequired: true, reason: 'Raise pass mark' });
    expect(v2.status).toBe(201);
    expect(v2.body.version).toBe(2);

    // Batch A is unchanged: still on v1, candidate still qualified.
    const a = (await issuance().get(`/batches/${batchA}`).set(CENTRE)).body;
    expect(a.ruleVersionId).toBe(submitA.body.ruleVersion.id);
    expect(a.candidates[0]).toMatchObject({ qualified: true, reasons: [], evaluatedRuleVersionId: a.ruleVersionId });

    // Batch B, same scores, is submitted after the change -> v2 -> not qualified, with the reason.
    const batchB = await newBatch();
    await addCandidates(batchB, SCORES);
    const submitB = await issuance().post(`/batches/${batchB}/submit`).set(CENTRE);
    expect(submitB.status).toBe(200);
    expect(submitB.body.ruleVersion).toEqual({ id: v2.body.id, version: 2 });
    const b = (await issuance().get(`/batches/${batchB}`).set(CENTRE)).body;
    expect(b.candidates[0]).toMatchObject({
      qualified: false,
      reasons: ['Marks 45 are below the pass mark 50'],
      evaluatedRuleVersionId: v2.body.id,
    });

    // The decision is traceable: actor, role, time, rule version.
    const audit = await db.query(`select * from batch_transitions where batch_id = $1`, [batchB]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      from_status: 'DRAFT',
      to_status: 'SUBMITTED',
      actor_id: 'centre-admin-1',
      actor_role: 'CENTRE',
      rule_version_id: v2.body.id,
    });
  });

  it('a rule scheduled for the future is not applied yet', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const v3 = await addRule({ minAttendance: 99, minMarks: 99, practicalRequired: true, effectiveFrom: future });
    expect(v3.status).toBe(201);
    const batch = await newBatch();
    await addCandidates(batch, SCORES);
    const res = await issuance().post(`/batches/${batch}/submit`).set(CENTRE);
    expect(res.body.ruleVersion.version).toBe(2);
  });

  it('two concurrent submits of the same batch: exactly one wins', async () => {
    const batch = await newBatch();
    await addCandidates(batch, SCORES);
    const results = await Promise.all([
      issuance().post(`/batches/${batch}/submit`).set(CENTRE),
      issuance().post(`/batches/${batch}/submit`).set(CENTRE),
    ]);
    // Loser gets 409 (lost the optimistic lock) or 403 (saw SUBMITTED already).
    expect(results.map((r) => r.status).sort()).toEqual([200, expect.any(Number)]);
    expect([403, 409]).toContain(results.find((r) => r.status !== 200)!.status);
    const audit = await db.query(`select count(*)::int as n from batch_transitions where batch_id = $1`, [batch]);
    expect(audit.rows[0].n).toBe(1);
  });

  it('guards: empty batch 422, other centre 404, wrong role 403, resubmitting 403', async () => {
    const empty = await newBatch();
    expect((await issuance().post(`/batches/${empty}/submit`).set(CENTRE)).status).toBe(422);

    const batch = await newBatch();
    await addCandidates(batch, SCORES);
    expect((await issuance().post(`/batches/${batch}/submit`).set(OTHER_CENTRE)).status).toBe(404);
    expect((await issuance().post(`/batches/${batch}/submit`).set(DISTRICT)).status).toBe(403);
    expect((await issuance().post(`/batches/${batch}/submit`).set(CENTRE)).status).toBe(200);
    expect((await issuance().post(`/batches/${batch}/submit`).set(CENTRE)).status).toBe(403);
  });
});
