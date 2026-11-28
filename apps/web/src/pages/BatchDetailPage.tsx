import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { Card, ErrorBox, fmtDate, ReasonDialog, StatusBadge, Stepper } from '../components/ui';
import { useSession } from '../session';
import type { BatchDetail, Candidate, History, Transition, UploadError } from '../types';
import { useLoad } from '../useLoad';
import { DEMO_USERS, ROLE_LABEL, type DemoUser } from '../users';

const HEADER = 'candidate_ref,full_name,phone,attendance_pct,marks,practical_passed';

const sampleCsv = (withErrors: boolean) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase();
  const rows = [
    [`${tag}-001`, 'Asha Kumari', '+919876500001', 92, 78, 'yes'],
    [`${tag}-002`, 'Ravi Teja', '+919876500002', 81, 64, 'yes'],
    [`${tag}-003`, 'Meena Reddy', '+919876500003', 68, 71, 'yes'], // attendance too low
    [`${tag}-004`, '"Kumar, Suresh"', '+919876500004', 88, 35, 'yes'], // marks too low
    [`${tag}-005`, 'Fatima Begum', '+919876500005', 95, 82, 'no'], // practical not passed
    [`${tag}-006`, 'John Paul', '+919876500006', 77, 55, 'yes'],
  ];
  if (withErrors) {
    rows[1] = [`${tag}-002`, 'Ravi Teja', '+919876500002', 81, 140, 'yes']; // marks out of range
    rows[4] = [`${tag}-005`, 'Fatima Begum', '98765', 95, 82, 'maybe']; // bad phone + bad boolean
  }
  return [HEADER, ...rows.map((r) => r.join(','))].join('\n');
};

const nameOf = (id: string) => DEMO_USERS.find((u) => u.id === id)?.name ?? id;

export function BatchDetailPage() {
  const { id } = useParams();
  const { user } = useSession();
  const batch = useLoad(() => api<BatchDetail>('issuance', `/batches/${id}`, { user }), [id, user?.id]);
  const history = useLoad(() => api<History>('issuance', `/batches/${id}/history`, { user }), [id, user?.id]);
  const [tab, setTab] = useState<'candidates' | 'upload' | 'history'>('candidates');
  const [notice, setNotice] = useState<{ tone: string; text: string } | null>(null);

  const reloadAll = () => {
    batch.reload();
    history.reload();
  };

  // A success message belongs to the person who acted; clear it when the demo user changes.
  useEffect(() => setNotice(null), [user?.id, id]);

  if (batch.error) {
    return (
      <>
        <Link to="/batches">← Back to queue</Link>
        <div style={{ marginTop: 16 }}><ErrorBox error={batch.error} /></div>
      </>
    );
  }
  const b = batch.data;
  if (!b) return <div className="muted">Loading…</div>;

  const editable = user?.role === 'CENTRE' && (b.status === 'DRAFT' || b.status === 'SENT_BACK');
  const lastStop = [...(history.data?.transitions ?? [])].reverse().find((t) => t.action === 'REJECT' || t.action === 'SEND_BACK');
  const currentTab = tab === 'upload' && !editable ? 'candidates' : tab;

  return (
    <>
      <Link to="/batches" className="small">← Back to queue</Link>
      <div className="page-head" style={{ marginTop: 10 }}>
        <div>
          <div className="row">
            <h1>{b.name}</h1>
            <StatusBadge status={b.status} />
          </div>
          <div className="meta">
            <span>Course <b>{b.courseName}</b></span>
            <span>Centre <b>{b.centreName}</b> · {b.district}</span>
            <span>Rule <b>{b.rule ? `v${b.rule.version}` : 'locks on submit'}</b></span>
            <span>Review round <b>{b.reviewRound}</b></span>
            <span className="mono">#{b.id.slice(0, 8)} · v{b.version}</span>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <Stepper status={b.status} districtApprovals={b.districtApprovals} stoppedAt={lastStop?.fromStatus} />
      </div>

      {notice && <div className={`alert ${notice.tone}`}>{notice.text}</div>}
      {b.status === 'SENT_BACK' && lastStop && (
        <div className="alert warn">
          <b>Sent back by {nameOf(lastStop.actorId)}:</b> “{lastStop.reason}”. Fix the data, upload again and resubmit. Earlier approvals won’t count in the new round.
        </div>
      )}
      {b.status === 'REJECTED' && lastStop && (
        <div className="alert bad">
          <b>Rejected by {nameOf(lastStop.actorId)}:</b> “{lastStop.reason}”. This batch is closed.
        </div>
      )}
      {b.status === 'APPROVED' && !notice && (
        <div className="alert ok">
          <b>Approved.</b> {b.certificateCount} certificate{b.certificateCount === 1 ? '' : 's'} issued. They reach public verification within a second or two (via the event stream).
        </div>
      )}

      <div className="grid-2">
        <div className="card">
          <div className="tabs">
            <button className={`tab ${currentTab === 'candidates' ? 'active' : ''}`} onClick={() => setTab('candidates')}>
              Candidates ({b.candidates.length})
            </button>
            {editable && (
              <button className={`tab ${currentTab === 'upload' ? 'active' : ''}`} onClick={() => setTab('upload')}>
                Upload
              </button>
            )}
            <button className={`tab ${currentTab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
              Audit trail ({history.data?.transitions.length ?? 0})
            </button>
          </div>
          {currentTab === 'candidates' && <CandidatesTable candidates={b.candidates} evaluated={b.status !== 'DRAFT'} onUpload={editable ? () => setTab('upload') : undefined} />}
          {currentTab === 'upload' && (
            <UploadPanel
              batchId={b.id}
              user={user!}
              onDone={(n) => {
                setNotice({ tone: 'ok', text: `${n} candidates saved. Review them, then submit for district review.` });
                setTab('candidates');
                reloadAll();
              }}
            />
          )}
          {currentTab === 'history' && <Timeline transitions={history.data?.transitions ?? []} error={history.error} />}
        </div>

        <div className="stack">
          <ActionsCard batch={b} user={user!} onChanged={(text) => { setNotice(text ? { tone: 'ok', text } : null); reloadAll(); }} />
          {b.rule && (
            <Card title={`Qualification rule v${b.rule.version}`}>
              <div className="small">
                <div>Attendance ≥ <b>{b.rule.minAttendance}%</b></div>
                <div>Marks ≥ <b>{b.rule.minMarks}</b></div>
                <div>Practical {b.rule.practicalRequired ? <b>required</b> : 'not required'}</div>
                <p className="muted" style={{ marginBottom: 0 }}>Locked at first submission. Later rule changes don’t affect this batch.</p>
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function CandidatesTable({ candidates, evaluated, onUpload }: { candidates: Candidate[]; evaluated: boolean; onUpload?: () => void }) {
  if (candidates.length === 0) {
    return (
      <div className="empty">
        No candidates yet.
        {onUpload && (
          <div style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={onUpload}>Upload candidates</button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Candidate</th>
            <th className="num">Attend.</th>
            <th className="num">Marks</th>
            <th>Practical</th>
            <th>Result</th>
            <th>Certificate</th>
          </tr>
        </thead>
        <tbody>
          {candidates.map((c) => (
            <tr key={c.id}>
              <td>
                <b>{c.fullName}</b>
                <div className="muted small mono">{c.candidateRef}</div>
              </td>
              <td className="num">{c.attendancePct}%</td>
              <td className="num">{c.marks}</td>
              <td>{c.practicalPassed ? 'Passed' : 'Not passed'}</td>
              <td>
                {!evaluated || c.qualified === null ? (
                  <span className="muted small">Evaluated on submit</span>
                ) : c.qualified ? (
                  <span className="badge ok">Qualified</span>
                ) : (
                  <>
                    <span className="badge bad">Not qualified</span>
                    <ul className="small muted" style={{ margin: '6px 0 0', paddingLeft: 16 }}>
                      {(c.reasons ?? []).map((r) => <li key={r}>{r}</li>)}
                    </ul>
                  </>
                )}
              </td>
              <td>
                {c.certificateNumber ? (
                  <Link className="mono" to={`/verify/${c.certificateNumber}`}>{c.certificateNumber}</Link>
                ) : c.issuanceNote ? (
                  <span className="small muted">{c.issuanceNote}</span>
                ) : (
                  <span className="muted">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UploadPanel({ batchId, user, onDone }: { batchId: string; user: DemoUser; onDone: (n: number) => void }) {
  const [csv, setCsv] = useState('');
  const [rowErrors, setRowErrors] = useState<UploadError[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const upload = async () => {
    setBusy(true);
    setError(null);
    setRowErrors(null);
    try {
      const res = await api<{ inserted: number }>('issuance', `/batches/${batchId}/candidates`, { method: 'POST', csv, user });
      setCsv('');
      onDone(res.inserted);
    } catch (err) {
      const e = err as ApiError;
      if (e.status === 422 && Array.isArray(e.body?.errors)) setRowErrors(e.body.errors);
      else setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="muted" style={{ marginTop: 0 }}>
        The whole file is checked first. If any row is invalid, <b>nothing is saved</b> and every problem is listed. Uploading again replaces the
        current list.
      </p>
      <div className="drop">
        <div className="row" style={{ justifyContent: 'center' }}>
          <label className="btn">
            Choose CSV file…
            <input type="file" accept=".csv,text/csv" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); e.target.value = ''; }} />
          </label>
          <button className="btn" onClick={() => setCsv(sampleCsv(false))}>Use sample data</button>
          <button className="btn" onClick={() => setCsv(sampleCsv(true))}>Sample with errors</button>
          <a className="btn" download="skillpass-candidates-template.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(HEADER + '\n')}`}>
            Template
          </a>
        </div>
      </div>
      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="csv">CSV contents</label>
        <textarea id="csv" className="mono" rows={9} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={HEADER} />
      </div>
      {rowErrors && (
        <div className="alert bad">
          <b>Upload rejected. Nothing was saved.</b> {rowErrors.length} problem{rowErrors.length === 1 ? '' : 's'} found:
          <table style={{ marginTop: 8, background: 'transparent' }}>
            <thead>
              <tr><th>Row</th><th>Field</th><th>Problem</th></tr>
            </thead>
            <tbody>
              {rowErrors.map((r, i) => (
                <tr key={i}>
                  <td>{r.row === 0 ? 'File' : r.row}</td>
                  <td className="mono">{r.field}</td>
                  <td>{r.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorBox error={error} />
      <button className="btn primary" disabled={!csv.trim() || busy} onClick={upload}>
        {busy ? 'Validating…' : 'Validate & save'}
      </button>
    </div>
  );
}

function ActionsCard({ batch: b, user, onChanged }: { batch: BatchDetail; user: DemoUser; onChanged: (notice?: string) => void }) {
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'reject' | 'send-back' | null>(null);

  const run = async (path: string, body?: unknown, success?: (res: any) => string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api<any>('issuance', `/batches/${b.id}/${path}`, { method: 'POST', body, user });
      onChanged(success?.(res));
      return true;
    } catch (err) {
      setError(err as ApiError);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const role = user.role;
  const districtStep = b.status === 'SUBMITTED' || b.status === 'DISTRICT_REVIEW';
  let body: JSX.Element;

  if (role === 'CENTRE' && (b.status === 'DRAFT' || b.status === 'SENT_BACK')) {
    body = (
      <>
        <p className="small muted" style={{ marginTop: 0 }}>
          Submitting evaluates every candidate against the rule in force and sends the batch to the district office.
        </p>
        <button
          className="btn primary block"
          disabled={busy || b.candidates.length === 0}
          onClick={() =>
            run('submit', undefined, (r) => `Submitted under rule v${r.ruleVersion.version}: ${r.summary.qualified} of ${r.summary.total} candidates qualify.`)
          }
        >
          {b.status === 'SENT_BACK' ? 'Resubmit for review' : 'Submit for review'}
        </button>
      </>
    );
  } else if (role === 'DISTRICT_OFFICER' && districtStep) {
    body = (
      <>
        <p className="small muted" style={{ marginTop: 0 }}>
          {b.districtApprovals} of 2 district approvals this round.{' '}
          {b.approvedByMe ? 'You have already approved; a different officer must give the next one.' : 'Your approval counts once.'}
        </p>
        <div className="stack" style={{ gap: 8 }}>
          <button className="btn ok block" disabled={busy || b.approvedByMe} onClick={() => run('approve', undefined, (r) => r.batch.status === 'STATE_REVIEW' ? 'Quorum reached: batch moved to state review.' : 'Approval recorded. One more district officer needed.')}>
            Approve
          </button>
          <button className="btn block" disabled={busy} onClick={() => setDialog('send-back')}>Send back to centre</button>
          <button className="btn danger block" disabled={busy} onClick={() => setDialog('reject')}>Reject batch</button>
        </div>
      </>
    );
  } else if (role === 'STATE_OFFICER' && b.status === 'STATE_REVIEW') {
    body = (
      <>
        <p className="small muted" style={{ marginTop: 0 }}>
          Final approval issues a certificate to each of the <b>{b.qualifiedCount}</b> qualified candidates, in the same transaction.
        </p>
        <div className="stack" style={{ gap: 8 }}>
          <button className="btn ok block" disabled={busy} onClick={() => run('approve', undefined, (r) => `Approved. ${r.certificates?.issued ?? 0} certificates issued${r.certificates?.skipped?.length ? `, ${r.certificates.skipped.length} skipped (already certified)` : ''}.`)}>
            Approve & issue certificates
          </button>
          <button className="btn block" disabled={busy} onClick={() => setDialog('send-back')}>Send back to centre</button>
          <button className="btn danger block" disabled={busy} onClick={() => setDialog('reject')}>Reject batch</button>
        </div>
      </>
    );
  } else {
    body = <p className="small muted" style={{ margin: 0 }}>{waitingOn(b.status)}</p>;
  }

  return (
    <Card title="Your action">
      <ErrorBox error={error} />
      {error?.status === 409 && (
        <button className="btn sm" style={{ marginBottom: 12 }} onClick={() => { setError(null); onChanged(); }}>Reload latest</button>
      )}
      {body}
      <p className="small muted" style={{ marginBottom: 0 }}>Signed in as {ROLE_LABEL[role].toLowerCase()} · {user.name}</p>
      {dialog && (
        <ReasonDialog
          title={dialog === 'reject' ? 'Reject this batch?' : 'Send back to the centre?'}
          intro={dialog === 'reject' ? 'Rejection is final. The centre cannot resubmit this batch.' : 'The centre can fix the data and resubmit. Approvals start again in a new round.'}
          confirmLabel={dialog === 'reject' ? 'Reject batch' : 'Send back'}
          danger={dialog === 'reject'}
          onCancel={() => setDialog(null)}
          onConfirm={async (reason) => {
            const ok = await run(dialog, { reason }, () => (dialog === 'reject' ? 'Batch rejected.' : 'Sent back to the centre.'));
            if (ok) setDialog(null);
          }}
        />
      )}
    </Card>
  );
}

const waitingOn = (status: string) =>
  ({
    DRAFT: 'Waiting for the centre to upload candidates and submit.',
    SENT_BACK: 'Waiting for the centre to fix and resubmit.',
    SUBMITTED: 'Waiting for district officers (2 approvals needed).',
    DISTRICT_REVIEW: 'Waiting for a second district officer.',
    STATE_REVIEW: 'Waiting for the state office’s final decision.',
    APPROVED: 'Complete. Certificates have been issued.',
    REJECTED: 'Closed. No further action is possible.',
  })[status] ?? 'No action for you at this step.';

const ACTION_LABEL: Record<Transition['action'], string> = {
  SUBMIT: 'Submitted',
  DISTRICT_APPROVE: 'District approval',
  STATE_APPROVE: 'Final approval',
  REJECT: 'Rejected',
  SEND_BACK: 'Sent back',
};

function Timeline({ transitions, error }: { transitions: Transition[]; error: ApiError | null }) {
  if (error) return <ErrorBox error={error} />;
  if (transitions.length === 0) return <div className="empty">No decisions yet.</div>;
  return (
    <ul className="timeline">
      {transitions.map((t) => (
        <li key={t.id}>
          <span className={`pin ${t.action === 'REJECT' ? 'bad' : t.action === 'SEND_BACK' ? 'warn' : t.action === 'STATE_APPROVE' ? 'ok' : ''}`} />
          <div className="row">
            <b>{ACTION_LABEL[t.action]}</b>
            <span className="muted small">
              {t.fromStatus.replace('_', ' ').toLowerCase()} → {t.toStatus.replace('_', ' ').toLowerCase()}
            </span>
            <span className="spacer" />
            <span className="muted small">{fmtDate(t.at)}</span>
          </div>
          <div className="small">
            {nameOf(t.actorId)} <span className="muted">· {ROLE_LABEL[t.actorRole]}</span>
            <span className="muted mono"> · rule {t.ruleVersionId?.slice(0, 8) ?? '—'} · batch v{t.batchVersion}</span>
          </div>
          {t.reason && <div className="reason small">“{t.reason}”</div>}
        </li>
      ))}
    </ul>
  );
}
