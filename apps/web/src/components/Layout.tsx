import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useSession } from "../session";
import { DEMO_USERS, ROLE_LABEL } from "../users";

/** Polls both services' /health so a stopped service is visible right away (demo: stop issuance). */
function Health() {
  const [state, setState] = useState<Record<string, boolean | null>>({
    issuance: null,
    verification: null,
  });
  useEffect(() => {
    let live = true;
    const check = async () => {
      const entries = await Promise.all(
        ["issuance", "verification"].map(async (s) => {
          try {
            const r = await fetch(`/api/${s}/health`);
            return [s, r.ok] as const;
          } catch {
            return [s, false] as const;
          }
        }),
      );
      if (live) setState(Object.fromEntries(entries));
    };
    check();
    const t = setInterval(check, 4000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return (
    <div className="health" title="Live /health of each service">
      {Object.entries(state).map(([s, up]) => (
        <span key={s}>
          <span className={`dot ${up === null ? "" : up ? "up" : "down"}`} />
          {s}
        </span>
      ))}
    </div>
  );
}

function UserSwitcher() {
  const { user, setUser } = useSession();
  return (
    <div className="switcher">
      <div className="avatar">
        {user
          ? user.name
              .split(" ")
              .map((w) => w[0])
              .slice(0, 2)
              .join("")
          : "?"}
      </div>
      <div>
        <label htmlFor="acting-as">Acting as (demo login)</label>
        <select
          id="acting-as"
          value={user?.id ?? ""}
          onChange={(e) =>
            setUser(DEMO_USERS.find((u) => u.id === e.target.value) ?? null)
          }
          style={{ minWidth: 280, padding: "4px 8px" }}
        >
          <option value="">Public visitor (not signed in)</option>
          {DEMO_USERS.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} — {ROLE_LABEL[u.role]}, {u.detail}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const queueLabel =
    user?.role === "CENTRE"
      ? "My batches"
      : user?.role === "STATE_OFFICER"
        ? "State queue"
        : "District queue";
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">
            <svg width="16" height="16" viewBox="0 0 32 32">
              <path
                d="M8 16.5l5 5L24 10.5"
                fill="none"
                stroke="#fff"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          SkillPass
        </div>
        <nav className="nav">
          {user && (
            <>
              <div className="nav-label">Workspace</div>
              <NavLink to="/batches" end>
                {queueLabel}
              </NavLink>
              {user.role === "CENTRE" && (
                <NavLink to="/batches/new">New batch</NavLink>
              )}
              <NavLink to="/rules">Course rules</NavLink>
            </>
          )}
          <div className="nav-label">Public</div>
          <NavLink to="/verify">Verify a certificate</NavLink>
        </nav>
        <div className="sidebar-foot">State Skills Programme</div>
      </aside>
      <div className="main">
        <header className="topbar">
          <UserSwitcher />
          <Health />
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
