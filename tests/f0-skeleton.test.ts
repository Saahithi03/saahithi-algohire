import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { adminPool, as, issuance, verification } from './helpers.js';

describe('Feature 0 — skeleton', () => {
  const issuanceDb = adminPool('issuance');
  const verificationDb = adminPool('verification');
  afterAll(async () => {
    await Promise.all([issuanceDb.end(), verificationDb.end()]);
  });

  it('both services are healthy (DB + Redis reachable)', async () => {
    for (const svc of [issuance(), verification()]) {
      const res = await svc.get('/health');
      expect(res.status).toBe(200);
      expect(res.body.checks).toEqual({ db: true, redis: true });
    }
  });

  it('migrations ran and seed data exists in each service DB', async () => {
    const users = await issuanceDb.query('select id, role from users order by id');
    expect(users.rows.map((r) => r.id)).toContain('district-officer-1');
    const keys = await verificationDb.query('select id, key_hash from partner_api_keys');
    expect(keys.rowCount).toBeGreaterThanOrEqual(2);
    // Keys are stored hashed, never in plaintext.
    expect(keys.rows.every((k) => /^[0-9a-f]{64}$/.test(k.key_hash))).toBe(true);
  });

  it('a service role cannot connect to another service database', async () => {
    const client = new pg.Client({
      connectionString: 'postgres://issuance_svc:issuance_pw@localhost:5432/verification',
    });
    await expect(client.connect()).rejects.toThrow(/permission denied/i);
    await client.end().catch(() => {});
  });

  describe('auth stub', () => {
    it('accepts a seeded user with their real role', async () => {
      const res = await issuance().get('/me').set(as('centre-admin-1', 'CENTRE'));
      expect(res.status).toBe(200);
      expect(res.body.actor).toEqual({ id: 'centre-admin-1', role: 'CENTRE', centreId: 'CTR-001', district: null });
    });

    it('rejects missing headers with 401', async () => {
      expect((await issuance().get('/me')).status).toBe(401);
    });

    it('rejects a user claiming a role they do not have', async () => {
      const res = await issuance().get('/me').set(as('centre-admin-1', 'STATE_OFFICER'));
      expect(res.status).toBe(401);
    });
  });

  it('echoes a caller-supplied correlation id, or mints one', async () => {
    const given = await issuance().get('/health').set('X-Correlation-Id', 'test-corr-123');
    expect(given.headers['x-correlation-id']).toBe('test-corr-123');
    const minted = await issuance().get('/health');
    expect(minted.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
