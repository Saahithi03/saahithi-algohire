import { useState, type ReactNode } from 'react';
import type { ApiError } from '../api';
import type { BatchStatus } from '../types';

const STATUS: Record<BatchStatus, { label: string; tone: string }> = {
  DRAFT: { label: 'Draft', tone: '' },
  SUBMITTED: { label: 'Submitted', tone: 'info' },
  DISTRICT_REVIEW: { label: 'District review', tone: 'warn' },
  STATE_REVIEW: { label: 'State review', tone: 'primary' },
  APPROVED: { label: 'Approved', tone: 'ok' },
  REJECTED: { label: 'Rejected', tone: 'bad' },
  SENT_BACK: { label: 'Sent back', tone: 'warn' },
};

export const StatusBadge = ({ status }: { status: BatchStatus }) => (
  <span className={`badge ${STATUS[status].tone}`}>{STATUS[status].label}</span>
);

/** Error box that always shows the correlation id, so a support person can find the log lines. */
export function ErrorBox({ error, title }: { error: ApiError | null; title?: string }) {
  if (!error) return null;
  return (
    <div className="alert bad" role="alert">
      <b>{title ?? errorTitle(error.status)}</b> {error.message}
      {error.correlationId && (
        <span className="ref">
          Reference: <code>{error.correlationId}</code>
        </span>
      )}
    </div>
  );
}

const errorTitle = (status: number) =>
  status === 403 ? 'Not allowed.' : status === 409 ? 'Someone else changed this first.' : status === 0 || status >= 500 ? 'Service problem.' : 'Could not complete.';

const STEPS: { key: BatchStatus; label: string }[] = [
  { key: 'DRAFT', label: 'Draft' },
  { key: 'SUBMITTED', label: 'Submitted' },
  { key: 'DISTRICT_REVIEW', label: 'District review' },
  { key: 'STATE_REVIEW', label: 'State review' },
  { key: 'APPROVED', label: 'Approved' },
];

/** Workflow progress. REJECTED / SENT_BACK are shown as a stop at the step where it happened. */
export function Stepper({ status, districtApprovals, stoppedAt }: { status: BatchStatus; districtApprovals: number; stoppedAt?: BatchStatus }) {
  const stopped = status === 'REJECTED' || status === 'SENT_BACK';
  const currentKey = stopped ? (stoppedAt ?? 'SUBMITTED') : status;
  const currentIdx = STEPS.findIndex((s) => s.key === currentKey);
  return (
    <div className="stepper">
      {STEPS.map((s, i) => {
        const done = i < currentIdx || status === 'APPROVED';
        const current = i === currentIdx && status !== 'APPROVED';
        const cls = done ? 'done' : current ? (stopped ? 'current stopped' : 'current') : '';
        let label = s.label;
        if (s.key === 'DISTRICT_REVIEW' && !stopped && (status === 'SUBMITTED' || status === 'DISTRICT_REVIEW')) {
          label = `District review (${districtApprovals}/2)`;
        }
        if (current && stopped) label = status === 'REJECTED' ? 'Rejected here' : 'Sent back here';
        return (
          <div key={s.key} className={`step ${cls}`}>
            <div className="circle">{done ? '✓' : current && stopped ? '!' : i + 1}</div>
            {label}
          </div>
        );
      })}
    </div>
  );
}

/** Reject / send back: a reason is mandatory (also enforced by the API and a DB CHECK). */
export function ReasonDialog({
  title,
  intro,
  confirmLabel,
  danger,
  onCancel,
  onConfirm,
}: {
  title: string;
  intro: string;
  confirmLabel: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="overlay" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h2>{title}</h2>
        <p className="muted" style={{ marginTop: 0 }}>{intro}</p>
        <div className="field">
          <label htmlFor="reason">Reason (required, recorded in the audit trail)</label>
          <textarea id="reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Attendance sheet for week 3 is missing" />
        </div>
        <div className="row">
          <span className="spacer" />
          <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            className={`btn ${danger ? 'danger' : 'primary'}`}
            disabled={!reason.trim() || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(reason.trim());
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Saving…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export const Card = ({ children, title, actions }: { children: ReactNode; title?: string; actions?: ReactNode }) => (
  <div className="card">
    {(title || actions) && (
      <div className="row" style={{ marginBottom: 12 }}>
        {title && <h2 style={{ margin: 0 }}>{title}</h2>}
        <span className="spacer" />
        {actions}
      </div>
    )}
    {children}
  </div>
);

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
