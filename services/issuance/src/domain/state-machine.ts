import { HttpError, type Role } from '@skillpass/shared';
import type { BatchStatus } from '../db/schema.js';

/**
 * The approval workflow as data. Pure: no DB, so it can be unit-tested exhaustively.
 *
 *   DRAFT ─submit─▶ SUBMITTED ─district approve─▶ DISTRICT_REVIEW ─(quorum)─▶ STATE_REVIEW ─state approve─▶ APPROVED
 *     ▲                 │                             │                          │
 *     └──── SENT_BACK ◀─┴──── send back (reason) ─────┴──────────────────────────┤
 *                       └──── reject (reason) ──▶ REJECTED (terminal) ◀──────────┘
 *
 * The first district approval moves SUBMITTED -> DISTRICT_REVIEW; the
 * DISTRICT_QUORUM-th distinct officer's approval moves it on to STATE_REVIEW.
 */
export const DISTRICT_QUORUM = 2;

export const ACTIONS = ['SUBMIT', 'DISTRICT_APPROVE', 'STATE_APPROVE', 'REJECT', 'SEND_BACK'] as const;
export type Action = (typeof ACTIONS)[number];

type Permission = { action: Action; role: Role; from: BatchStatus[] };

const DISTRICT_STEP: BatchStatus[] = ['SUBMITTED', 'DISTRICT_REVIEW'];
const STATE_STEP: BatchStatus[] = ['STATE_REVIEW'];

/** Who may do what, at which step. Anything not listed is forbidden. */
export const PERMISSIONS: Permission[] = [
  { action: 'SUBMIT', role: 'CENTRE', from: ['DRAFT', 'SENT_BACK'] },
  { action: 'DISTRICT_APPROVE', role: 'DISTRICT_OFFICER', from: DISTRICT_STEP },
  { action: 'REJECT', role: 'DISTRICT_OFFICER', from: DISTRICT_STEP },
  { action: 'SEND_BACK', role: 'DISTRICT_OFFICER', from: DISTRICT_STEP },
  { action: 'STATE_APPROVE', role: 'STATE_OFFICER', from: STATE_STEP },
  { action: 'REJECT', role: 'STATE_OFFICER', from: STATE_STEP },
  { action: 'SEND_BACK', role: 'STATE_OFFICER', from: STATE_STEP },
];

export const REASON_REQUIRED: ReadonlySet<Action> = new Set(['REJECT', 'SEND_BACK']);

/** Role + step check. Throws 403 if this role may not take this action at this step. */
export const authorize = (action: Action, status: BatchStatus, role: Role) => {
  const ok = PERMISSIONS.some((p) => p.action === action && p.role === role && p.from.includes(status));
  if (!ok) throw new HttpError(403, `${role} cannot ${action} a batch in status ${status}`);
};

/** Where the batch goes. `approvalsIncludingThis` = distinct district approvals in this round. */
export const nextStatus = (action: Action, approvalsIncludingThis = 0): BatchStatus => {
  switch (action) {
    case 'SUBMIT':
      return 'SUBMITTED';
    case 'DISTRICT_APPROVE':
      return approvalsIncludingThis >= DISTRICT_QUORUM ? 'STATE_REVIEW' : 'DISTRICT_REVIEW';
    case 'STATE_APPROVE':
      return 'APPROVED';
    case 'REJECT':
      return 'REJECTED';
    case 'SEND_BACK':
      return 'SENT_BACK';
  }
};
