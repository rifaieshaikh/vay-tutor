import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, Health, Session } from "../api";

type SessionContextValue = {
  health: Health | null;
  session: Session | null;
  ready: boolean;
  error: string;
  refresh: () => Promise<void>;
  can: (action: string) => boolean;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    const nextHealth = await api<Health>("/api/v1/health");
    setHealth(nextHealth);
    if (!nextHealth.bootstrapped) {
      setSession(null);
      return;
    }
    try {
      setSession(await api<Session>("/api/v1/auth/session"));
    } catch {
      setSession(null);
    }
  }, []);

  useEffect(() => {
    refresh()
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setReady(true));
  }, [refresh]);

  const value = useMemo<SessionContextValue>(
    () => ({
      health,
      session,
      ready,
      error,
      refresh,
      can: (action: string) => Boolean(session?.actions.includes(action)),
    }),
    [health, session, ready, error, refresh],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used within SessionProvider");
  return value;
}
