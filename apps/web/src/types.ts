import type { Role } from './users';

export type BatchStatus = 'DRAFT' | 'SUBMITTED' | 'DISTRICT_REVIEW' | 'STATE_REVIEW' | 'APPROVED' | 'REJECTED' | 'SENT_BACK';

export type Rule = {
  id: string;
  courseId: string;
  version: number;
  minAttendance: number;
  minMarks: number;
  practicalRequired: boolean;
  effectiveFrom: string;
  createdBy: string;
  reason: string;
  createdAt: string;
};

export type Course = { id: string; name: string; currentRule: Rule | null };

export type BatchSummary = {
  id: string;
  name: string;
  status: BatchStatus;
  version: number;
  reviewRound: number;
  centreId: string;
  centreName: string;
  district: string;
  courseId: string;
  courseName: string;
  ruleVersionId: string | null;
  ruleVersion: number | null;
  candidateCount: number;
  qualifiedCount: number;
  districtApprovals: number;
  approvedByMe: boolean;
  certificateCount: number;
  submittedAt: string | null;
  updatedAt: string;
  createdAt: string;
};

export type Candidate = {
  id: string;
  candidateRef: string;
  fullName: string;
  phone: string;
  attendancePct: number;
  marks: number;
  practicalPassed: boolean;
  qualified: boolean | null;
  reasons: string[] | null;
  issuanceNote: string | null;
  certificateNumber: string | null;
  certificateStatus: 'VALID' | 'CANCELLED' | null;
};

export type BatchDetail = BatchSummary & { rule: Rule | null; candidates: Candidate[] };

export type Transition = {
  id: string;
  action: 'SUBMIT' | 'DISTRICT_APPROVE' | 'STATE_APPROVE' | 'REJECT' | 'SEND_BACK';
  fromStatus: BatchStatus;
  toStatus: BatchStatus;
  actorId: string;
  actorRole: Role;
  reason: string | null;
  ruleVersionId: string | null;
  batchVersion: number;
  at: string;
};

export type History = { batchId: string; status: BatchStatus; transitions: Transition[] };

export type UploadError = { row: number; field: string; message: string };

export type VerifyResult =
  | { certificate_number: string; status: 'VALID' | 'CANCELLED'; course: string; issue_date: string; holder_name: string }
  | { certificate_number: string; status: 'NOT_FOUND' };
