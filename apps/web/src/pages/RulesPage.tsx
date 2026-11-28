import { useState } from 'react';
import { api, ApiError } from '../api';
import { Card, ErrorBox, fmtDate } from '../components/ui';
import { useSession } from '../session';
import type { Course, Rule } from '../types';
import { useLoad } from '../useLoad';
import { DEMO_USERS } from '../users';

export function RulesPage() {
  const { user } = useSession();
  const courses = useLoad(() => api<{ courses: Course[] }>('issuance', '/courses', { user }), [user?.id]);
  const list = (courses.data?.courses ?? []).filter((c) => !c.id.startsWith('CRS-T-'));
  const [selected, setSelected] = useState<string | null>(null);
  const courseId = selected ?? list[0]?.id ?? null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Course rules</h1>
          <p>Rules are data and history is permanent: a change adds a new version, and batches keep the version they were submitted under.</p>
        </div>
      </div>
      <ErrorBox error={courses.error} />
      <div className="grid-2 rules-grid">
        <div className="card" style={{ padding: 8 }}>
          {list.map((c) => (
            <button
              key={c.id}
              className="btn block"
              style={{ justifyContent: 'space-between', border: 'none', background: c.id === courseId ? 'var(--primary-soft)' : 'transparent', height: 'auto', padding: '10px 12px', textAlign: 'left' }}
              onClick={() => setSelected(c.id)}
            >
              <span>
                {c.name}
                <div className="small muted" style={{ fontWeight: 400 }}>{c.id}</div>
              </span>
              <span className="badge primary">v{c.currentRule?.version ?? '—'}</span>
            </button>
          ))}
        </div>
        {courseId && <CourseRules key={courseId} course={list.find((c) => c.id === courseId)!} canEdit={user?.role === 'STATE_OFFICER'} onChanged={courses.reload} />}
      </div>
    </>
  );
}

function CourseRules({ course, canEdit, onChanged }: { course: Course; canEdit: boolean; onChanged: () => void }) {
  const { user } = useSession();
  const versions = useLoad(() => api<{ versions: Rule[] }>('issuance', `/courses/${course.id}/rules`, { user }), [course.id]);
  const current = course.currentRule;
  const [form, setForm] = useState({
    minAttendance: current?.minAttendance ?? 75,
    minMarks: current?.minMarks ?? 40,
    practicalRequired: current?.practicalRequired ?? true,
    effectiveFrom: '',
    reason: '',
  });
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = [...(versions.data?.versions ?? [])].reverse();
  return (
    <div className="stack">
      <Card title={`${course.name}: version history`}>
        <ErrorBox error={versions.error} />
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Version</th>
                <th className="num">Attendance</th>
                <th className="num">Marks</th>
                <th>Practical</th>
                <th>Effective from</th>
                <th>Changed by / reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <b>v{r.version}</b>{' '}
                    {r.id === current?.id && <span className="badge ok">In force</span>}
                    {new Date(r.effectiveFrom) > new Date() && <span className="badge info">Scheduled</span>}
                  </td>
                  <td className="num">≥ {r.minAttendance}%</td>
                  <td className="num">≥ {r.minMarks}</td>
                  <td>{r.practicalRequired ? 'Required' : 'Not required'}</td>
                  <td className="small">{fmtDate(r.effectiveFrom)}</td>
                  <td className="small">
                    {DEMO_USERS.find((u) => u.id === r.createdBy)?.name ?? r.createdBy}
                    <div className="muted">{r.reason}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {canEdit ? (
        <Card title="Publish a new version">
          {saved && <div className="alert ok">{saved}</div>}
          <ErrorBox error={error} />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              setSaved(null);
              try {
                const r = await api<Rule>('issuance', `/courses/${course.id}/rules`, {
                  method: 'POST',
                  user,
                  body: {
                    minAttendance: Number(form.minAttendance),
                    minMarks: Number(form.minMarks),
                    practicalRequired: form.practicalRequired,
                    reason: form.reason,
                    ...(form.effectiveFrom && { effectiveFrom: new Date(form.effectiveFrom).toISOString() }),
                  },
                });
                setSaved(`Version ${r.version} published. Batches already submitted keep their version.`);
                setForm((f) => ({ ...f, reason: '', effectiveFrom: '' }));
                versions.reload();
                onChanged();
              } catch (err) {
                setError(err as ApiError);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="att">Min attendance (%)</label>
                <input id="att" type="number" min={0} max={100} value={form.minAttendance} onChange={(e) => setForm({ ...form, minAttendance: Number(e.target.value) })} />
              </div>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="marks">Pass mark</label>
                <input id="marks" type="number" min={0} max={100} value={form.minMarks} onChange={(e) => setForm({ ...form, minMarks: Number(e.target.value) })} />
              </div>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="eff">Effective from (optional)</label>
                <input id="eff" type="datetime-local" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
                <span className="hint">Blank = immediately</span>
              </div>
            </div>
            <label className="check field">
              <input type="checkbox" checked={form.practicalRequired} onChange={(e) => setForm({ ...form, practicalRequired: e.target.checked })} />
              Practical assessment required
            </label>
            <div className="field">
              <label htmlFor="why">Reason for the change</label>
              <input id="why" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Raise pass mark after 2026 syllabus review" />
            </div>
            <button className="btn primary" disabled={busy || !form.reason.trim()}>{busy ? 'Publishing…' : `Publish v${(rows[0]?.version ?? 0) + 1}`}</button>
          </form>
        </Card>
      ) : (
        <p className="muted small">Only the state office can publish rule changes.</p>
      )}
    </div>
  );
}
