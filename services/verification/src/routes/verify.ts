import { eq } from 'drizzle-orm';
import { Router } from 'express';
import type { Db } from '../db/client.js';
import { certificates } from '../db/schema.js';

/**
 * Public, unauthenticated verification. Reads ONLY verification's own projection,
 * so it keeps answering when issuance is down.
 * Minimal payload (rule 7): status, course, issue date, masked name. No phone,
 * no candidate id, no centre, no batch.
 */
export const verifyRouter = (db: Db) => {
  const r = Router();
  r.get('/verify/:number', async (req, res) => {
    const number = String(req.params.number).trim().toUpperCase();
    const [cert] = number.length <= 64
      ? await db.select().from(certificates).where(eq(certificates.certificateNumber, number))
      : [];
    if (!cert) {
      res.status(404).json({ certificate_number: number, status: 'NOT_FOUND' });
      return;
    }
    res.json({
      certificate_number: cert.certificateNumber,
      status: cert.status,
      course: cert.courseName,
      issue_date: cert.issuedAt.toISOString().slice(0, 10),
      holder_name: cert.holderNameMasked,
    });
  });
  return r;
};
