export type Role = 'CENTRE' | 'DISTRICT_OFFICER' | 'STATE_OFFICER';
export type DemoUser = { id: string; name: string; role: Role; detail: string };

/**
 * The seeded users (services/issuance/src/db/seed.ts). Picking one sets the
 * X-User-Id / X-Role stub-auth headers; the server still checks the pair
 * against its user directory. Stands in for a real login (JWT/OIDC).
 */
export const DEMO_USERS: DemoUser[] = [
  { id: 'centre-admin-1', name: 'Centre Admin One', role: 'CENTRE', detail: 'Hyderabad Skills Centre' },
  { id: 'centre-admin-2', name: 'Centre Admin Two', role: 'CENTRE', detail: 'Warangal Training Institute' },
  { id: 'district-officer-1', name: 'District Officer One', role: 'DISTRICT_OFFICER', detail: 'Hyderabad district' },
  { id: 'district-officer-2', name: 'District Officer Two', role: 'DISTRICT_OFFICER', detail: 'Hyderabad district' },
  { id: 'district-officer-3', name: 'District Officer Three', role: 'DISTRICT_OFFICER', detail: 'Hyderabad district' },
  { id: 'state-officer-1', name: 'State Officer One', role: 'STATE_OFFICER', detail: 'State skills office' },
];

export const ROLE_LABEL: Record<Role, string> = {
  CENTRE: 'Training centre',
  DISTRICT_OFFICER: 'District officer',
  STATE_OFFICER: 'State officer',
};
