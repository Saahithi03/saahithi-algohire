import { afterAll, describe, expect, it } from 'vitest';
import { validateRows } from '../services/issuance/src/domain/candidate-upload.js';
import { adminPool, as, issuance } from './helpers.js';

const CENTRE = as('centre-admin-1', 'CENTRE');
const OTHER_CENTRE = as('centre-admin-2', 'CENTRE');

const row = (n: number, overrides: Record<string, unknown> = {}) => ({
  candidate_ref: `CAND-${n}`,
  full_name: `Candidate ${n}`,
  phone: '+919876543210',
  attendance_pct: 80,
  marks: 60,
  practical_passed: true,
  ...overrides,
});

const CSV_HEADER = 'candidate_ref,full_name,phone,attendance_pct,marks,practical_passed';

describe('Feature 2 — row validation (pure)', () => {
  it('collects every error with row + field, not just the first', () => {
    const r = validateRows([row(1), row(2, { marks: 120 }), row(3), row(4, { phone: '' }), row(5)]);
    expect(r).toEqual({
      ok: false,
      errors: [
        { row: 2, field: 'marks', message: 'marks must be between 0 and 100' },
        { row: 4, field: 'phone', message: 'phone is required' },
      ],
    });
  });

  it('coerces CSV strings, treats blank as missing (not 0), and normalises refs', () => {
    const r = validateRows([{ ...row(1), candidate_ref: 'cand-1', attendance_pct: '75', marks: '40', practical_passed: 'yes' }]);
    expect(r).toEqual({ ok: true, rows: [{ ...row(1), attendance_pct: 75, marks: 40, practical_passed: true }] });
    const blank = validateRows([{ ...row(1), marks: '' }]);
    expect(blank.ok).toBe(false);
  });

  it('rejects duplicate candidate_refs (case-insensitive) and unknown fields', () => {
    const r = validateRows([row(1), { ...row(1), candidate_ref: 'cand-1' }, { ...row(3), grade: 'A' }]);
    expect(r).toEqual({
      ok: false,
      errors: [
        { row: 2, field: 'candidate_ref', message: 'Duplicate candidate_ref (also on row 1)' },
        { row: 3, field: 'grade', message: 'Unknown field' },
      ],
    });
  });
});

describe('Feature 2 — all-or-nothing upload (against the stack)', () => {
  const db = adminPool('issuance');
  afterAll(() => db.end());

  const newBatch = async () => {
    const res = await issuance().post('/batches').set(CENTRE).send({ courseId: 'CRS-ELEC', name: 'Upload test' });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const count = async (batchId: string) =>
    (await db.query('select count(*)::int as n from candidates where batch_id = $1', [batchId])).rows[0].n as number;
  const upload = (batchId: string, rows: unknown[], headers = CENTRE) =>
    issuance().post(`/batches/${batchId}/candidates`).set(headers).send({ rows });
  const uploadCsv = (batchId: string, csv: string) =>
    issuance().post(`/batches/${batchId}/candidates`).set(CENTRE).set('Content-Type', 'text/csv').send(csv);

  it('a file with 2 bad rows returns both errors and saves nothing', async () => {
    const batch = await newBatch();
    // Existing good data: proves a rejected upload doesn't even delete what was there.
    expect((await upload(batch, [row(1), row(2), row(3)])).status).toBe(201);
    expect(await count(batch)).toBe(3);

    const res = await upload(batch, [row(10), row(11, { marks: 120 }), row(12), row(13, { phone: 'not-a-phone' }), row(14)]);
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual([
      { row: 2, field: 'marks', message: 'marks must be between 0 and 100' },
      { row: 4, field: 'phone', message: 'phone must be in international format, e.g. +919876543210' },
    ]);
    expect(await count(batch)).toBe(3);
  });

  it('CSV upload: 2 bad rows -> both errors, nothing saved; valid CSV -> all rows saved', async () => {
    const batch = await newBatch();
    const bad = [CSV_HEADER, 'A-1,Asha,+919000000001,80,55,yes', 'A-2,Ravi,+919000000002,abc,55,yes', 'A-3,Meena,+919000000003,80,55,maybe'].join('\n');
    const rejected = await uploadCsv(batch, bad);
    expect(rejected.status).toBe(422);
    expect(rejected.body.errors).toEqual([
      { row: 2, field: 'attendance_pct', message: 'attendance_pct must be a number' },
      { row: 3, field: 'practical_passed', message: 'practical_passed must be true/false' },
    ]);
    expect(await count(batch)).toBe(0);

    const good = [CSV_HEADER, 'A-1,Asha,+919000000001,80,55,yes', '"A-2","Ravi, Kumar",+919000000002,90,70,no'].join('\r\n');
    const ok = await uploadCsv(batch, good);
    expect(ok.status).toBe(201);
    expect(ok.body.inserted).toBe(2);
    const names = await db.query('select full_name from candidates where batch_id = $1 order by candidate_ref', [batch]);
    expect(names.rows.map((r) => r.full_name)).toEqual(['Asha', 'Ravi, Kumar']);
  });

  it('a CSV with a missing column is reported once, as a header error', async () => {
    const batch = await newBatch();
    const res = await uploadCsv(batch, 'candidate_ref,full_name,phone,marks,practical_passed\nA-1,Asha,+919000000001,55,yes');
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual([{ row: 0, field: '(header)', message: 'Missing column(s): attendance_pct' }]);
  });

  it('re-uploading replaces the list (idempotent retry), and 1,000 rows go in one transaction', async () => {
    const batch = await newBatch();
    const rows = Array.from({ length: 1000 }, (_, i) => row(i + 1));
    expect((await upload(batch, rows)).status).toBe(201);
    expect((await upload(batch, rows)).status).toBe(201);
    expect(await count(batch)).toBe(1000);
  });

  it('uploaded rows flow into submission and are evaluated', async () => {
    const batch = await newBatch();
    await upload(batch, [row(1), row(2, { marks: 10 })]);
    const res = await issuance().post(`/batches/${batch}/submit`).set(CENTRE);
    expect(res.status).toBe(200);
    expect(res.body.summary).toEqual({ total: 2, qualified: 1, notQualified: 1 });
  });

  it('upload racing submit: never a 500, and a submitted batch never has unevaluated candidates', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) {
      const batch = await newBatch();
      await upload(batch, Array.from({ length: 200 }, (_, n) => row(n + 1)));
      const replacement = Array.from({ length: 200 }, (_, n) => row(n + 1000));
      const [up, sub] = await Promise.all([
        upload(batch, replacement),
        issuance().post(`/batches/${batch}/submit`).set(CENTRE),
      ]);
      statuses.push(up.status, sub.status);
      const state = await db.query(
        `select b.status, count(*) filter (where c.qualified is null)::int as unevaluated
           from batches b join candidates c on c.batch_id = b.id where b.id = $1 group by b.status`,
        [batch],
      );
      if (state.rows[0].status === 'SUBMITTED') expect(state.rows[0].unevaluated).toBe(0);
    }
    expect(statuses.filter((s) => s >= 500)).toEqual([]);
  });

  it('guards: another centre gets 404; a submitted batch is locked (403)', async () => {
    const batch = await newBatch();
    expect((await upload(batch, [row(1)], OTHER_CENTRE)).status).toBe(404);
    await upload(batch, [row(1)]);
    await issuance().post(`/batches/${batch}/submit`).set(CENTRE);
    expect((await upload(batch, [row(2)])).status).toBe(403);
    expect(await count(batch)).toBe(1);
  });
});
