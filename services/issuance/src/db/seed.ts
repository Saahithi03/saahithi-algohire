import type { Db } from './client.js';
import { courseRuleVersions, courses, trainingCentres, users } from './schema.js';

/**
 * Demo reference data. Idempotent (ON CONFLICT DO NOTHING) so it is safe to run
 * on every startup. IDs are human-readable so tests and curl examples can use them.
 */
export const SEED = {
  courses: [
    { id: 'CRS-ELEC', name: 'Electrician (Level 4)' },
    { id: 'CRS-WELD', name: 'Welding Technician' },
    { id: 'CRS-DATA', name: 'Data Entry Operator' },
  ],
  centres: [
    { id: 'CTR-001', name: 'Hyderabad Skills Centre', district: 'Hyderabad' },
    { id: 'CTR-002', name: 'Warangal Training Institute', district: 'Warangal' },
  ],
  users: [
    { id: 'centre-admin-1', name: 'Centre Admin One', role: 'CENTRE', centreId: 'CTR-001' },
    { id: 'centre-admin-2', name: 'Centre Admin Two', role: 'CENTRE', centreId: 'CTR-002' },
    { id: 'district-officer-1', name: 'District Officer One', role: 'DISTRICT_OFFICER', district: 'Hyderabad' },
    { id: 'district-officer-2', name: 'District Officer Two', role: 'DISTRICT_OFFICER', district: 'Hyderabad' },
    { id: 'district-officer-3', name: 'District Officer Three', role: 'DISTRICT_OFFICER', district: 'Hyderabad' },
    { id: 'state-officer-1', name: 'State Officer One', role: 'STATE_OFFICER' },
  ],
  /** Version 1 of each course's qualification rule. */
  rules: [
    { courseId: 'CRS-ELEC', minAttendance: 75, minMarks: 40, practicalRequired: true },
    { courseId: 'CRS-WELD', minAttendance: 80, minMarks: 50, practicalRequired: true },
    { courseId: 'CRS-DATA', minAttendance: 70, minMarks: 35, practicalRequired: false },
  ],
} as const;

export const seed = async (db: Db) => {
  await db.transaction(async (tx) => {
    await tx.insert(courses).values([...SEED.courses]).onConflictDoNothing();
    await tx.insert(trainingCentres).values([...SEED.centres]).onConflictDoNothing();
    await tx.insert(users).values([...SEED.users]).onConflictDoNothing();
    await tx
      .insert(courseRuleVersions)
      .values(
        SEED.rules.map((r) => ({
          ...r,
          version: 1,
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          createdBy: 'state-officer-1',
          reason: 'Initial programme rule',
        })),
      )
      .onConflictDoNothing();
  });
};
