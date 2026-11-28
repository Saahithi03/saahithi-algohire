import { afterAll, describe, expect, it } from 'vitest';
import { authorize, nextStatus } from '../services/issuance/src/domain/state-machine.js';
import { adminPool, as, issuance } from './helpers.js';

const CENTRE = as('centre-admin-1', 'CENTRE');
const CENTRE_WARANGAL = as('centre-admin-2', 'CENTRE');
const D1 = as('district-officer-1', 'DISTRICT_OFFICER');
const D2 = as('district-officer-2', 'DISTRICT_OFFICER');
const D3 = as('district-officer-3', 'DISTRICT_OFFICER');
const STATE = as('state-officer-1', 'STATE_OFFICER');

describe('Feature 3 — state machine (pure)', () => {
  it('allows each role only at its own step', () => {
    expect(() => authorize('DISTRICT_APPROVE', 'SUBMITTED', 'DISTRICT_OFFICER')).not.toThrow();
    expect(() => authorize('DISTRICT_APPROVE', 'STATE_REVIEW', 'DISTRICT_OFFICER')).toThrow(/cannot/);
    expect(() => authorize('STATE_APPROVE', 'DISTRICT_REVIEW', 'STATE_OFFICER')).toThrow(/cannot/);
    expect(() => authorize('REJECT', 'STATE_REVIEW', 'DISTRICT_OFFICER')).toThrow(/cannot/);
    expect(() => authorize('SUBMIT', 'APPROVED', 'CENTRE')).toThrow(/cannot/);
    expect(() => authorize('SEND_BACK', 'REJECTED', 'STATE_OFFICER')).toThrow(/cannot/);
  });

  it('needs 2 district approvals to reach state review', () => {
    expect(nextStatus('DISTRICT_APPROVE', 1)).toBe('DISTRICT_REVIEW');
    expect(nextStatus('DISTRICT_APPROVE', 2)).toBe('STATE_REVIEW');
  });
});

describe('Feature 3 — approval workflow (against the stack)', () => {
  const db = adminPool('issuance');
  afterAll(() => db.end());

  const submittedBatch = async (centre = CENTRE) => {
    const created = await issuance().post('/batches').set(centre).send({ courseId: 'CRS-ELEC', name: 'Approval test' });
    const id = created.body.id as string;
    const rows = [1, 2].map((n) => ({
      candidate_ref: `AP-${n}`,
      full_name: `Approval Candidate ${n}`,
      phone: '+919876543210',
      attendance_pct: 90,
      marks: 70,
      practical_passed: true,
    }));
    expect((await issuance().post(`/batches/${id}/candidates`).set(centre).send({ rows })).status).toBe(201);
    expect((await issuance().post(`/batches/${id}/submit`).set(centre)).status).toBe(200);
    return id;
  };
  const approve = (id: string, who: Record<string, string>) => issuance().post(`/batches/${id}/approve`).set(who);
  const status = async (id: string) => (await db.query('select status from batches where id = $1', [id])).rows[0].status;
  const approvalCount = async (id: string) =>
    (await db.query('select count(*)::int as n from approvals where batch_id = $1', [id])).rows[0].n as number;

  it('happy path: 2 distinct district officers, then the state officer -> APPROVED, fully traceable', async () => {
    const id = await submittedBatch();
    expect((await approve(id, D1)).body.batch.status).toBe('DISTRICT_REVIEW');
    expect((await approve(id, D2)).body.batch.status).toBe('STATE_REVIEW');
    expect((await approve(id, STATE)).body.batch.status).toBe('APPROVED');

    const history = (await issuance().get(`/batches/${id}/history`).set(STATE)).body;
    expect(history.transitions.map((t: any) => [t.action, t.actorId, t.actorRole, t.toStatus])).toEqual([
      ['SUBMIT', 'centre-admin-1', 'CENTRE', 'SUBMITTED'],
      ['DISTRICT_APPROVE', 'district-officer-1', 'DISTRICT_OFFICER', 'DISTRICT_REVIEW'],
      ['DISTRICT_APPROVE', 'district-officer-2', 'DISTRICT_OFFICER', 'STATE_REVIEW'],
      ['STATE_APPROVE', 'state-officer-1', 'STATE_OFFICER', 'APPROVED'],
    ]);
    // Every decision carries the rule version it was made under, and a timestamp.
    const ruleIds = new Set(history.transitions.map((t: any) => t.ruleVersionId));
    expect(ruleIds.size).toBe(1);
    expect([...ruleIds][0]).toBeTruthy();
    expect(history.transitions.every((t: any) => t.at)).toBe(true);
  });

  it('two concurrent approvals (Promise.all) -> the batch advances exactly once', async () => {
    const id = await submittedBatch();
    await approve(id, D1);
    // D2 and D3 race for the quorum-reaching approval.
    const results = await Promise.all([approve(id, D2), approve(id, D3)]);
    // Exactly one wins. The loser either lost the optimistic lock mid-flight (409)
    // or arrived after the winner committed and saw STATE_REVIEW, the wrong step (403).
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect([403, 409]).toContain(results.find((r) => r.status !== 200)!.status);
    expect(await status(id)).toBe('STATE_REVIEW');
    expect(await approvalCount(id)).toBe(2); // the loser's approval was rolled back with it
    const toStateReview = await db.query(
      `select count(*)::int as n from batch_transitions where batch_id = $1 and to_status = 'STATE_REVIEW'`,
      [id],
    );
    expect(toStateReview.rows[0].n).toBe(1);
  });

  it('two concurrent final approvals -> APPROVED exactly once', async () => {
    const id = await submittedBatch();
    await approve(id, D1);
    await approve(id, D2);
    const results = await Promise.all([approve(id, STATE), approve(id, STATE), approve(id, STATE)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.every((r) => [200, 403, 409].includes(r.status))).toBe(true);
    const approved = await db.query(
      `select count(*)::int as n from batch_transitions where batch_id = $1 and to_status = 'APPROVED'`,
      [id],
    );
    expect(approved.rows[0].n).toBe(1);
  });

  it('the same officer cannot approve twice (sequentially or concurrently)', async () => {
    const id = await submittedBatch();
    expect((await approve(id, D1)).status).toBe(200);
    const again = await approve(id, D1);
    expect(again.status).toBe(409);
    expect(await status(id)).toBe('DISTRICT_REVIEW');

    const id2 = await submittedBatch();
    const both = await Promise.all([approve(id2, D1), approve(id2, D1)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]); // already-approved or lost-lock: both 409
    expect(await approvalCount(id2)).toBe(1);
  });

  it('wrong role or wrong step -> 403', async () => {
    const id = await submittedBatch();
    expect((await approve(id, CENTRE)).status).toBe(403); // centre can't approve at all
    expect((await approve(id, STATE)).status).toBe(403); // state officer, but it's the district step
    await approve(id, D1);
    await approve(id, D2);
    expect((await approve(id, D3)).status).toBe(403); // district officer, but it's the state step
    expect((await issuance().post(`/batches/${id}/reject`).set(D3).send({ reason: 'x' })).status).toBe(403);
    await approve(id, STATE);
    expect((await approve(id, STATE)).status).toBe(403); // already APPROVED

    // District scoping: a Hyderabad officer can't act on a Warangal centre's batch.
    const warangal = await submittedBatch(CENTRE_WARANGAL);
    expect((await approve(warangal, D1)).status).toBe(403);
  });

  it('reject and send back require a reason; REJECTED is terminal', async () => {
    const id = await submittedBatch();
    expect((await issuance().post(`/batches/${id}/reject`).set(D1).send({})).status).toBe(400);
    expect((await issuance().post(`/batches/${id}/reject`).set(D1).send({ reason: '   ' })).status).toBe(400);
    const rejected = await issuance().post(`/batches/${id}/reject`).set(D1).send({ reason: 'Attendance sheets missing' });
    expect(rejected.body.batch.status).toBe('REJECTED');
    expect((await approve(id, D2)).status).toBe(403);
    expect((await issuance().post(`/batches/${id}/submit`).set(CENTRE)).status).toBe(403);

    // The DB enforces it too: an audit row for a rejection without a reason is refused.
    await expect(
      db.query(
        `insert into batch_transitions (batch_id, action, from_status, to_status, actor_id, actor_role, batch_version)
         values ($1, 'REJECT', 'SUBMITTED', 'REJECTED', 'district-officer-1', 'DISTRICT_OFFICER', 99)`,
        [id],
      ),
    ).rejects.toThrow(/transition_reason_required/);
  });

  it('send back -> centre fixes + resubmits -> a fresh review round (old approvals do not count)', async () => {
    const id = await submittedBatch();
    await approve(id, D1);
    const sent = await issuance().post(`/batches/${id}/send-back`).set(D2).send({ reason: 'Fix candidate AP-2 phone' });
    expect(sent.body.batch.status).toBe('SENT_BACK');

    // Centre corrects the data and resubmits.
    const fixed = [1, 2].map((n) => ({
      candidate_ref: `AP-${n}`,
      full_name: `Approval Candidate ${n}`,
      phone: '+919800000000',
      attendance_pct: 90,
      marks: 70,
      practical_passed: true,
    }));
    expect((await issuance().post(`/batches/${id}/candidates`).set(CENTRE).send({ rows: fixed })).status).toBe(201);
    const resubmitted = await issuance().post(`/batches/${id}/submit`).set(CENTRE);
    expect(resubmitted.body.batch.reviewRound).toBe(2);

    // D1 approved in round 1; in round 2 that doesn't count, and D1 may approve again.
    const again = await approve(id, D1);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ batch: { status: 'DISTRICT_REVIEW' }, districtApprovals: 1 });
    expect((await approve(id, D2)).body.batch.status).toBe('STATE_REVIEW');

    const sendBack = await db.query(`select reason from batch_transitions where batch_id = $1 and action = 'SEND_BACK'`, [id]);
    expect(sendBack.rows[0].reason).toBe('Fix candidate AP-2 phone');
  });
});
