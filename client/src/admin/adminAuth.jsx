import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { adminClient } from "../lib/api";

const AdminAuthContext = createContext(null);

export const adminApi = adminClient.api;

export function AdminAuthProvider({ children }) {
  const [admin, setAdmin] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    adminClient.onLogout(() => setAdmin(null));
    adminClient.refreshSession().then((s) => {
      if (s) setAdmin(s.user);
      setReady(true);
    });
  }, []);

  const startSession = useCallback((data) => {
    adminClient.setAccessToken(data.accessToken);
    setAdmin(data.user);
  }, []);

  const logout = useCallback(async () => {
    await adminApi("/admin/auth/logout", { method: "POST" }).catch(() => {});
    adminClient.setAccessToken(null);
    setAdmin(null);
  }, []);

  const value = useMemo(() => ({ admin, ready, setAdmin, startSession, logout }), [admin, ready, startSession, logout]);
  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export const useAdminAuth = () => useContext(AdminAuthContext);
