import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { ErrorBox, fmtDate, StatusBadge } from '../components/ui';
import { useSession } from '../session';
import type { BatchStatus, BatchSummary } from '../types';
import { useLoad } from '../useLoad';
import type { Role } from '../users';

/** What each role has to act on. */
const MY_STEP: Record<Role, BatchStatus[]> = {
  CENTRE: ['DRAFT', 'SENT_BACK'],
  DISTRICT_OFFICER: ['SUBMITTED', 'DISTRICT_REVIEW'],
  STATE_OFFICER: ['STATE_REVIEW'],
};

const COPY: Record<Role, { title: string; sub: string }> = {
  CENTRE: { title: 'My batches', sub: 'Upload candidates, submit for review, and fix anything sent back.' },
  DISTRICT_OFFICER: { title: 'District queue', sub: 'Each batch needs approval from 2 different district officers.' },
  STATE_OFFICER: { title: 'State queue', sub: 'Final approval issues certificates to every qualified candidate.' },
};

export function BatchesPage() {
  const { user } = useSession();
  const navigate = useNavigate();
  const role = user!.role;
  const [filter, setFilter] = useState<'mine' | 'all'>('mine');
  const statuses = filter === 'mine' ? MY_STEP[role].join(',') : '';
  const { data, error, loading } = useLoad(
    () => api<{ batches: BatchSummary[] }>('issuance', `/batches${statuses ? `?status=${statuses}` : ''}`, { user }),
    [user?.id, statuses],
  );
  const batches = (data?.batches ?? []).filter((b) => !b.courseId.startsWith('CRS-T-')); // hide test-run fixtures

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{COPY[role].title}</h1>
          <p>{COPY[role].sub}</p>
        </div>
        {role === 'CENTRE' && (
          <Link className="btn primary" to="/batches/new">
            + New batch
          </Link>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 12 }}>
          <button className={`btn sm ${filter === 'mine' ? 'primary' : ''}`} onClick={() => setFilter('mine')}>
            Needs my action
          </button>
          <button className={`btn sm ${filter === 'all' ? 'primary' : ''}`} onClick={() => setFilter('all')}>
            All visible to me
          </button>
          <span className="spacer" />
          <span className="muted small">{loading ? 'Loading…' : `${batches.length} batch${batches.length === 1 ? '' : 'es'}`}</span>
        </div>
        <ErrorBox error={error} />
        {error ? null : !loading && batches.length === 0 ? (
          <div className="empty">Nothing here right now.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>Course</th>
                  <th>Centre</th>
                  <th>Status</th>
                  <th className="num">Qualified</th>
                  <th>District sign-off</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id} className="clickable" onClick={() => navigate(`/batches/${b.id}`)}>
                    <td>
                      <b>{b.name}</b>
                      <div className="muted small mono">{b.id.slice(0, 8)}</div>
                    </td>
                    <td>{b.courseName}</td>
                    <td>
                      {b.centreName}
                      <div className="muted small">{b.district}</div>
                    </td>
                    <td>
                      <StatusBadge status={b.status} />
                      {b.approvedByMe && role === 'DISTRICT_OFFICER' && (
                        <div className="muted small" style={{ marginTop: 4 }}>You approved</div>
                      )}
                    </td>
                    <td className="num">
                      {b.status === 'DRAFT' ? `${b.candidateCount} uploaded` : `${b.qualifiedCount} / ${b.candidateCount}`}
                    </td>
                    <td>{['SUBMITTED', 'DISTRICT_REVIEW'].includes(b.status) ? `${b.districtApprovals} of 2` : '—'}</td>
                    <td className="muted small">{fmtDate(b.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
