import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { as, issuance } from './helpers.js';

const CENTRE_1 = as('centre-admin-1', 'CENTRE');
const CENTRE_2 = as('centre-admin-2', 'CENTRE');
const D1 = as('district-officer-1', 'DISTRICT_OFFICER'); // Hyderabad
const STATE = as('state-officer-1', 'STATE_OFFICER');

describe('UI read endpoints — visibility follows jurisdiction', () => {
  const mk = async (headers: Record<string, string>) =>
    (await issuance().post('/batches').set(headers).send({ courseId: 'CRS-DATA', name: `vis-${randomUUID().slice(0, 6)}` })).body
      .id as string;

  it('GET /batches: centre sees own, district sees its district, state sees all', async () => {
    const hyd = await mk(CENTRE_1); // CTR-001, Hyderabad
    const wgl = await mk(CENTRE_2); // CTR-002, Warangal
    const ids = async (h: Record<string, string>) =>
      ((await issuance().get('/batches').set(h)).body.batches as { id: string }[]).map((b) => b.id);

    expect(await ids(CENTRE_1)).toContain(hyd);
    expect(await ids(CENTRE_1)).not.toContain(wgl);
    expect(await ids(D1)).toContain(hyd);
    expect(await ids(D1)).not.toContain(wgl);
    expect(await ids(STATE)).toEqual(expect.arrayContaining([hyd, wgl]));

    // Detail obeys the same rule.
    expect((await issuance().get(`/batches/${wgl}`).set(D1)).status).toBe(404);
    expect((await issuance().get(`/batches/${wgl}`).set(CENTRE_1)).status).toBe(404);
  });

  it('GET /batches?status= filters, and rejects unknown statuses', async () => {
    const res = await issuance().get('/batches?status=DRAFT').set(CENTRE_1);
    expect(res.status).toBe(200);
    expect(res.body.batches.every((b: { status: string }) => b.status === 'DRAFT')).toBe(true);
    expect((await issuance().get('/batches?status=NOPE').set(CENTRE_1)).status).toBe(400);
  });

  it('GET /courses returns each course with the rule currently in force', async () => {
    const res = await issuance().get('/courses').set(CENTRE_1);
    const elec = res.body.courses.find((c: { id: string }) => c.id === 'CRS-ELEC');
    expect(elec.currentRule).toMatchObject({ courseId: 'CRS-ELEC', version: expect.any(Number) });
  });
});
