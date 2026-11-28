import { z } from 'zod';

export const ROLES = ['CENTRE', 'DISTRICT_OFFICER', 'STATE_OFFICER'] as const;
export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;

/** The authenticated caller. `centreId` is set for CENTRE users, `district` for district officers. */
export type Actor = { id: string; role: Role; centreId?: string | null; district?: string | null };
