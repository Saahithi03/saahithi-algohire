import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { BatchDetailPage } from './pages/BatchDetailPage';
import { BatchesPage } from './pages/BatchesPage';
import { NewBatchPage } from './pages/NewBatchPage';
import { RulesPage } from './pages/RulesPage';
import { VerifyPage } from './pages/VerifyPage';
import { useSession } from './session';

/** Workspace pages need a (demo) signed-in user; public visitors only get Verify. */
function SignedIn({ children }: { children: ReactNode }) {
  const { user } = useSession();
  if (!user) {
    return (
      <div className="card empty">
        <h2>Choose who you are acting as</h2>
        <p>Pick a user in the “Acting as” menu above to open the workspace, or use the public certificate check.</p>
      </div>
    );
  }
  return <>{children}</>;
}

export function App() {
  const { user } = useSession();
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to={user ? '/batches' : '/verify'} replace />} />
        <Route path="/batches" element={<SignedIn><BatchesPage /></SignedIn>} />
        <Route path="/batches/new" element={<SignedIn><NewBatchPage /></SignedIn>} />
        <Route path="/batches/:id" element={<SignedIn><BatchDetailPage /></SignedIn>} />
        <Route path="/rules" element={<SignedIn><RulesPage /></SignedIn>} />
        <Route path="/verify" element={<VerifyPage />} />
        <Route path="/verify/:number" element={<VerifyPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
