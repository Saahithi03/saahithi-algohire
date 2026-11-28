import { createContext, useContext, useState, type ReactNode } from 'react';
import { DEMO_USERS, type DemoUser } from './users';

type Session = { user: DemoUser | null; setUser: (u: DemoUser | null) => void };
const SessionContext = createContext<Session>({ user: null, setUser: () => {} });
const KEY = 'skillpass.actingAs';

const load = (): DemoUser | null => {
  try {
    const id = localStorage.getItem(KEY);
    return DEMO_USERS.find((u) => u.id === id) ?? null;
  } catch {
    return null;
  }
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<DemoUser | null>(load);
  const setUser = (u: DemoUser | null) => {
    setUserState(u);
    try {
      if (u) localStorage.setItem(KEY, u.id);
      else localStorage.removeItem(KEY);
    } catch {
      /* private mode: session just isn't remembered */
    }
  };
  return <SessionContext.Provider value={{ user, setUser }}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);
