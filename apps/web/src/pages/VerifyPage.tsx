import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { ErrorBox } from '../components/ui';
import type { VerifyResult } from '../types';

/**
 * Public check: no login, talks only to the verification service. It keeps working
 * when issuance is stopped (watch the health dots in the top bar).
 */
export function VerifyPage() {
  const { number } = useParams();
  const navigate = useNavigate();
  const [input, setInput] = useState(number ?? '');
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!number) {
      setResult(null);
      return;
    }
    setInput(number);
    setBusy(true);
    setError(null);
    api<VerifyResult>('verification', `/verify/${encodeURIComponent(number)}`)
      .then(setResult)
      .catch((e: ApiError) => {
        if (e.status === 404 && e.body?.status === 'NOT_FOUND') setResult(e.body);
        else {
          setResult(null);
          setError(e);
        }
      })
      .finally(() => setBusy(false));
  }, [number]);

  return (
    <div className="verify-hero">
      <h1>Verify a SkillPass certificate</h1>
      <p className="muted">Enter the certificate number printed on the certificate. Anyone can check it; no sign-in needed.</p>
      <form
        className="verify-form"
        onSubmit={(e) => {
          e.preventDefault();
          const n = input.trim().toUpperCase();
          if (n) navigate(`/verify/${n}`);
        }}
      >
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="SP-ELEC-3F9A0C12B7DE" aria-label="Certificate number" />
        <button className="btn primary" disabled={!input.trim() || busy}>{busy ? 'Checking…' : 'Verify'}</button>
      </form>

      <div style={{ marginTop: 16 }}><ErrorBox error={error} /></div>

      {result && (
        <div className="result" aria-live="polite">
          {result.status === 'VALID' && <div className="result-head ok">✓ Valid certificate</div>}
          {result.status === 'CANCELLED' && <div className="result-head bad">✕ Cancelled. This certificate is no longer valid</div>}
          {result.status === 'NOT_FOUND' && <div className="result-head none">No certificate with this number</div>}
          {result.status !== 'NOT_FOUND' ? (
            <dl>
              <dt>Certificate</dt>
              <dd className="mono">{result.certificate_number}</dd>
              <dt>Holder</dt>
              <dd>{result.holder_name}</dd>
              <dt>Course</dt>
              <dd>{result.course}</dd>
              <dt>Issued on</dt>
              <dd>{new Date(result.issue_date).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</dd>
            </dl>
          ) : (
            <dl>
              <dt>Searched for</dt>
              <dd className="mono">{result.certificate_number}</dd>
            </dl>
          )}
        </div>
      )}
      <p className="small muted" style={{ marginTop: 20 }}>
        For privacy, only the holder’s initials are shown. Employers verifying in bulk should use the partner API.
      </p>
    </div>
  );
}
