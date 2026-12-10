import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, onLogout, refreshSession, setAccessToken } from "./api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  // On load: restore the session from the refresh cookie, if any.
  useEffect(() => {
    onLogout(() => setUser(null));
    refreshSession().then((s) => {
      if (s) setUser(s.user);
      setReady(true);
    });
  }, []);

  const startSession = useCallback((data) => {
    setAccessToken(data.accessToken);
    setUser(data.user);
  }, []);

  const logout = useCallback(async (everywhere = false) => {
    try {
      await api(everywhere ? "/auth/logout-all" : "/auth/logout", { method: "POST" });
      if (everywhere) await api("/auth/logout", { method: "POST" }).catch(() => {});
    } catch {
      /* already logged out */
    }
    setAccessToken(null);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, ready, setUser, startSession, logout }), [user, ready, startSession, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
