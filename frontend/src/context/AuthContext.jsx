import { useCallback, useEffect, useMemo, useState } from "react";
import { AuthContext } from "./AuthContextObject";
import { apiFetch, clearSession, setCsrfToken } from "../utils/apiClient";
import { unsubscribeBrowserFromPush } from "../utils/pushClient";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshSession = useCallback(async () => {
    try {
      const response = await apiFetch("/api/auth/profile", {
        method: "GET",
        skipUnauthorizedEvent: true,
      });

      if (!response.ok) {
        setUser(null);
        return null;
      }

      const data = await response.json();
      setUser(data.user || null);
      return data.user || null;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await apiFetch("/api/auth/profile", {
          method: "GET",
          skipUnauthorizedEvent: true,
        });
        if (!active) return;
        if (!response.ok) {
          setUser(null);
          return;
        }
        const data = await response.json();
        if (active) setUser(data.user || null);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      setUser(null);
    };
    window.addEventListener("routineos:unauthorized", handleUnauthorized);
    return () =>
      window.removeEventListener("routineos:unauthorized", handleUnauthorized);
  }, []);

  const loginSuccess = useCallback((userData, csrfToken) => {
    if (csrfToken) {
      setCsrfToken(csrfToken);
    }
    // Remove any legacy localStorage auth keys
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setUser(userData || null);
    setLoading(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      const endpoint = await unsubscribeBrowserFromPush();
      if (endpoint) {
        await apiFetch("/api/notifications/subscribe", {
          method: "DELETE",
          skipUnauthorizedEvent: true,
          body: JSON.stringify({ endpoint }),
        });
      }
      await apiFetch("/api/auth/logout", {
        method: "POST",
        skipUnauthorizedEvent: true,
      });
    } catch {
      // Clear local session state even if network request fails
    } finally {
      clearSession();
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      loginSuccess,
      logout,
      refreshSession,
    }),
    [user, loading, loginSuccess, logout, refreshSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
