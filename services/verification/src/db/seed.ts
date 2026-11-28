import { createHash } from 'node:crypto';
import type { Db } from './client.js';
import { partnerApiKeys } from './schema.js';

export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');

/**
 * DEMO ONLY: plaintext keys are listed here so tests and the README can use them.
 * In a real deployment keys are generated once, shown to the partner, and only
 * the hash is ever persisted.
 */
export const DEMO_PARTNERS = [
  { id: 'partner-a', partnerName: 'Acme Hiring', key: 'demo-partner-a-key', ratePerSec: 5, burst: 10 },
  { id: 'partner-b', partnerName: 'Beta Staffing', key: 'demo-partner-b-key', ratePerSec: 5, burst: 10 },
] as const;

export const seed = async (db: Db) => {
  await db
    .insert(partnerApiKeys)
    .values(
      DEMO_PARTNERS.map(({ key, ...p }) => ({ ...p, keyHash: hashApiKey(key) })),
    )
    .onConflictDoNothing();
};
