import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { certificateNumber } from '../services/issuance/src/domain/certificate-number.js';
import { compose, waitFor } from './docker.js';
import { adminPool, as, issuance, verification } from './helpers.js';

const CENTRE = as('centre-admin-1', 'CENTRE');
const D1 = as('district-officer-1', 'DISTRICT_OFFICER');
const D2 = as('district-officer-2', 'DISTRICT_OFFICER');
const STATE = as('state-officer-1', 'STATE_OFFICER');

const issuanceDb = adminPool('issuance');
const verificationDb = adminPool('verification');
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
afterAll(async () => {
  await Promise.all([issuanceDb.end(), verificationDb.end(), redis.quit()]);
});

/** Unique refs per test run: the one-VALID-certificate-per-person rule spans batches. */
const runId = randomUUID().slice(0, 6).toUpperCase();
let seq = 0;
const person = (overrides: Record<string, unknown> = {}) => {
  seq++;
  return {
    candidate_ref: `F4-${runId}-${seq}`,
    full_name: `Asha Kumari ${seq}`,
    phone: '+919876543210',
    attendance_pct: 90,
    marks: 70,
    practical_passed: true,
    ...overrides,
  };
};

/** Create -> upload -> submit -> D1 -> D2 -> state approval. Returns the final approval response. */
const approveBatch = async (rows: Record<string, unknown>[], correlationId = randomUUID()) => {
  const id = (await issuance().post('/batches').set(CENTRE).send({ courseId: 'CRS-ELEC', name: 'F4' })).body.id as string;
  expect((await issuance().post(`/batches/${id}/candidates`).set(CENTRE).send({ rows })).status).toBe(201);
  expect((await issuance().post(`/batches/${id}/submit`).set(CENTRE)).status).toBe(200);
  expect((await issuance().post(`/batches/${id}/approve`).set(D1)).status).toBe(200);
  expect((await issuance().post(`/batches/${id}/approve`).set(D2)).status).toBe(200);
  const final = await issuance().post(`/batches/${id}/approve`).set(STATE).set('X-Correlation-Id', correlationId);
  expect(final.status).toBe(200);
  return { id, final, correlationId };
};

const certNumbers = async (batchId: string) =>
  (await issuanceDb.query('select certificate_number from certificates where batch_id = $1', [batchId])).rows.map(
    (r) => r.certificate_number as string,
  );
const projectedCount = async (numbers: string[]) =>
  (await verificationDb.query('select count(*)::int as n from certificates where certificate_number = any($1)', [numbers]))
    .rows[0].n as number;

/** Publish an event straight to the stream (as a buggy relay or replay would). */
const xaddEvent = (event: Record<string, unknown>) =>
  redis.xadd('events', '*', 'event_id', String(event.event_id), 'type', String(event.type), 'event', JSON.stringify(event));

/** A fresh, valid CertificateIssued event for a certificate that exists nowhere else. */
const sentinelEvent = () => {
  const certificateId = randomUUID();
  return {
    event_id: randomUUID(),
    type: 'CertificateIssued',
    aggregate_id: certificateId,
    aggregate_version: 1,
    occurred_at: new Date().toISOString(),
    correlation_id: 'sentinel',
    payload: {
      certificate_id: certificateId,
      certificate_number: `SP-SENTINEL-${certificateId.slice(0, 8).toUpperCase()}`,
      status: 'VALID',
      course_id: 'CRS-ELEC',
      course_name: 'Electrician (Level 4)',
      candidate_ref: 'SENTINEL',
      holder_name: 'Sentinel Person',
      phone: '+910000000000',
      batch_id: randomUUID(),
      centre_id: 'CTR-001',
      issued_at: new Date().toISOString(),
      cancelled_at: null,
      cancel_reason: null,
    },
  };
};
/** The consumer is in-order per stream, so once a later sentinel is projected, everything before it was handled. */
const drainUpTo = async (event: ReturnType<typeof sentinelEvent>) => {
  await xaddEvent(event);
  await waitFor(() => projectedCount([event.payload.certificate_number]), (n) => n === 1);
};

/** The event log as stored in issuance's outbox, re-shaped into the published envelope. */
const outboxEnvelope = async (batchId: string) => {
  const { rows } = await issuanceDb.query(
    `select o.* from outbox o join certificates c on c.id::text = o.aggregate_id where c.batch_id = $1 limit 1`,
    [batchId],
  );
  const r = rows[0];
  return {
    event_id: r.event_id,
    type: r.type,
    aggregate_id: r.aggregate_id,
    aggregate_version: r.aggregate_version,
    occurred_at: new Date(r.occurred_at).toISOString(),
    correlation_id: r.correlation_id,
    payload: r.payload,
  };
};

describe('Feature 4 — certificate issuance via outbox', () => {
  it('final approval issues certificates + outbox events atomically; verification projects them', async () => {
    const rows = [person(), person(), person(), person({ marks: 10 })]; // 3 qualify, 1 doesn't
    const { id, final, correlationId } = await approveBatch(rows);
    expect(final.body.certificates).toEqual({ issued: 3, skipped: [] });

    // Deterministic numbers: derived from (batch, candidate).
    const numbers = await certNumbers(id);
    expect(numbers.sort()).toEqual(rows.slice(0, 3).map((r) => certificateNumber(id, r.candidate_ref, 'CRS-ELEC')).sort());

    // One outbox row per certificate, carrying the approving request's correlation id.
    const outbox = await issuanceDb.query(
      `select o.type, o.correlation_id from outbox o join certificates c on c.id::text = o.aggregate_id where c.batch_id = $1`,
      [id],
    );
    expect(outbox.rows).toHaveLength(3);
    expect(outbox.rows.every((r) => r.type === 'CertificateIssued' && r.correlation_id === correlationId)).toBe(true);

    // Relay -> stream -> consumer -> projection.
    await waitFor(() => projectedCount(numbers), (n) => n === 3);
    const processed = await verificationDb.query(
      `select count(*)::int as n from processed_events where correlation_id = $1`,
      [correlationId],
    );
    expect(processed.rows[0].n).toBe(3); // correlation id survived request -> outbox -> event -> consumer

    // Public verify: minimal payload, masked name, nothing personal.
    const res = await verification().get(`/verify/${numbers[0]!.toLowerCase()}`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['certificate_number', 'course', 'holder_name', 'issue_date', 'status']);
    expect(res.body).toMatchObject({ status: 'VALID', course: 'Electrician (Level 4)' });
    expect(res.body.holder_name).toMatch(/^A\*\*\* K\*\*\* \d\*\*\*$/); // "Asha Kumari 7" -> "A*** K*** 7***"
    expect(JSON.stringify(res.body)).not.toContain('+91');
    expect((await verification().get('/verify/SP-NOPE-000000000000')).body).toEqual({
      certificate_number: 'SP-NOPE-000000000000',
      status: 'NOT_FOUND',
    });
  });

  it('a person already holding a VALID certificate for the course is skipped, not double-certified', async () => {
    const p = person();
    await approveBatch([p]);
    const second = await approveBatch([{ ...p, full_name: 'Same Person Again' }, person()]);
    expect(second.final.body.certificates).toEqual({ issued: 1, skipped: [p.candidate_ref] });
    const valid = await issuanceDb.query(
      `select count(*)::int as n from certificates where candidate_ref = $1 and status = 'VALID'`,
      [p.candidate_ref],
    );
    expect(valid.rows[0].n).toBe(1);
    const note = await issuanceDb.query(`select issuance_note from candidates where batch_id = $1 and candidate_ref = $2`, [
      second.id,
      p.candidate_ref,
    ]);
    expect(note.rows[0].issuance_note).toMatch(/Already holds a valid certificate/);
  });
});

describe('Feature 4 — idempotent consumer', () => {
  it('the same event delivered twice (or three times) -> one row, one processed_events entry', async () => {
    const { id } = await approveBatch([person()]);
    const numbers = await certNumbers(id);
    await waitFor(() => projectedCount(numbers), (n) => n === 1);

    const event = await outboxEnvelope(id);
    await xaddEvent(event);
    await xaddEvent(event);
    await drainUpTo(sentinelEvent());

    expect(await projectedCount(numbers)).toBe(1);
    const seen = await verificationDb.query('select count(*)::int as n from processed_events where event_id = $1', [event.event_id]);
    expect(seen.rows[0].n).toBe(1);
  });

  it('a stale (not newer) version is ignored; an unparseable message goes to the DLQ and does not stall the stream', async () => {
    const { id } = await approveBatch([person()]);
    const numbers = await certNumbers(id);
    await waitFor(() => projectedCount(numbers), (n) => n === 1);
    const event = await outboxEnvelope(id);

    // Same version, different event id, claims CANCELLED -> must not overwrite (version not newer).
    const stale = { ...event, event_id: randomUUID(), payload: { ...(event.payload as object), status: 'CANCELLED' } };
    await xaddEvent(stale);
    const dlqBefore = await redis.xlen('events:dlq');
    await redis.xadd('events', '*', 'event', '{not json');
    await drainUpTo(sentinelEvent());

    const row = await verificationDb.query('select status from certificates where certificate_number = $1', [numbers[0]]);
    expect(row.rows[0].status).toBe('VALID');
    const outcome = await verificationDb.query('select outcome from processed_events where event_id = $1', [stale.event_id]);
    expect(outcome.rows[0].outcome).toBe('stale');
    expect(await redis.xlen('events:dlq')).toBe(dlqBefore + 1);
  });
});

describe('Feature 4 — failure injection', () => {
  it('kill the consumer mid-batch (SIGKILL) and restart -> no gaps, no duplicates', { timeout: 180_000 }, async () => {
    // Slow the consumer down (30ms/event) so we can reliably kill it partway through.
    compose('up -d --no-deps verification-consumer', { CONSUMER_FAULT_DELAY_MS: '30' });
    try {
      const rows = Array.from({ length: 120 }, () => person());
      const { id } = await approveBatch(rows);
      const numbers = await certNumbers(id);
      expect(numbers).toHaveLength(120);

      await waitFor(() => projectedCount(numbers), (n) => n >= 20, 60_000, 50);
      compose('kill -s SIGKILL verification-consumer');
      const atCrash = await projectedCount(numbers);
      expect(atCrash).toBeGreaterThan(0);
      expect(atCrash).toBeLessThan(120); // genuinely mid-batch

      // Restart at normal speed; it must pick up its own pending entries and continue.
      compose('up -d --no-deps verification-consumer', { CONSUMER_FAULT_DELAY_MS: '0' });
      await waitFor(() => projectedCount(numbers), (n) => n === 120, 60_000);

      // No gaps, no duplicates: exactly 120 projection rows and exactly one ledger entry per event.
      const eventIds = (
        await issuanceDb.query(
          `select o.event_id from outbox o join certificates c on c.id::text = o.aggregate_id where c.batch_id = $1`,
          [id],
        )
      ).rows.map((r) => r.event_id);
      const processed = await verificationDb.query(
        `select count(*)::int as n from processed_events where event_id = any($1::uuid[])`,
        [eventIds],
      );
      expect(processed.rows[0].n).toBe(120);
      // Everything acknowledged: nothing left pending in the group.
      await waitFor(async () => ((await redis.xpending('events', 'verification-projector')) as [number])[0], (n) => n === 0);
    } finally {
      compose('up -d --no-deps verification-consumer', { CONSUMER_FAULT_DELAY_MS: '0' });
    }
  });

  it('stop issuance -> verification still answers correctly', { timeout: 180_000 }, async () => {
    const { id } = await approveBatch([person()]);
    const [number] = await certNumbers(id);
    await waitFor(() => projectedCount([number!]), (n) => n === 1);

    compose('stop issuance');
    try {
      await expect(issuance().get('/health')).rejects.toThrow(); // issuance really is down
      const res = await verification().get(`/verify/${number}`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('VALID');
      expect((await verification().get('/verify/SP-NOPE-000000000000')).status).toBe(404);
    } finally {
      compose('up -d --wait issuance');
    }
  });
});
