import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { ErrorBox } from '../components/ui';
import { useSession } from '../session';
import type { BatchSummary, Course } from '../types';
import { useLoad } from '../useLoad';

export const ruleText = (r: Course['currentRule']) =>
  r ? `Attendance ≥ ${r.minAttendance}%, marks ≥ ${r.minMarks}${r.practicalRequired ? ', practical required' : ''}` : 'No rule in force';

export function NewBatchPage() {
  const { user } = useSession();
  const navigate = useNavigate();
  const courses = useLoad(() => api<{ courses: Course[] }>('issuance', '/courses', { user }), [user?.id]);
  const list = (courses.data?.courses ?? []).filter((c) => !c.id.startsWith('CRS-T-'));
  const [courseId, setCourseId] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = list.find((c) => c.id === courseId);

  if (user?.role !== 'CENTRE') {
    return <div className="card empty">Only training centres create batches.</div>;
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>New batch</h1>
          <p>Create the batch first, then upload its candidates. Nothing is sent for review until you submit.</p>
        </div>
      </div>
      <div className="card" style={{ maxWidth: 560 }}>
        <ErrorBox error={courses.error ?? error} />
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const b = await api<BatchSummary>('issuance', '/batches', { method: 'POST', body: { courseId, name }, user });
              navigate(`/batches/${b.id}`);
            } catch (err) {
              setError(err as ApiError);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="field">
            <label htmlFor="course">Course</label>
            <select id="course" value={courseId} onChange={(e) => setCourseId(e.target.value)} required>
              <option value="">Select a course…</option>
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {selected && (
              <span className="hint">
                Rule in force today (v{selected.currentRule?.version}): {ruleText(selected.currentRule)}. The batch locks to the rule in force when you submit.
              </span>
            )}
          </div>
          <div className="field">
            <label htmlFor="name">Batch name</label>
            <input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Electrician — Nov 2026 cohort" required maxLength={200} />
          </div>
          <button className="btn primary" disabled={busy || !courseId || !name.trim()}>
            {busy ? 'Creating…' : 'Create batch'}
          </button>
        </form>
      </div>
    </>
  );
}
