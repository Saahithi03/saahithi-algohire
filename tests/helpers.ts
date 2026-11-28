import pg from 'pg';
import request from 'supertest';

// Tests talk to the running compose stack from the host.
export const ISSUANCE_URL = process.env.ISSUANCE_URL ?? 'http://localhost:3001';
export const VERIFICATION_URL = process.env.VERIFICATION_URL ?? 'http://localhost:3002';
const PG_HOST = process.env.PG_HOST ?? 'localhost:5432';

export const issuance = () => request(ISSUANCE_URL);
export const verification = () => request(VERIFICATION_URL);

/** Auth stub headers for a seeded user. */
export const as = (userId: string, role: string) => ({ 'X-User-Id': userId, 'X-Role': role });

/** Superuser pool onto a service DB — for test assertions only (services never do this). */
export const adminPool = (database: 'issuance' | 'verification') =>
  new pg.Pool({ connectionString: `postgres://skillpass:skillpass@${PG_HOST}/${database}`, max: 4 });
