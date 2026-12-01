import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { io, type Socket } from "socket.io-client";
import { api } from "./api";
import type { AuthUser, ParticipantItem } from "./types";

interface AuthContextValue {
  user: AuthUser | null;
  profile: ParticipantItem | null;
  loading: boolean;
  socket: Socket | null;
  refreshMe: () => Promise<AuthUser | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<ParticipantItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [socket, setSocket] = useState<Socket | null>(null);

  const refreshMe = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const data = await api<{ user: AuthUser; profile: ParticipantItem | null }>("/api/auth/me");
      setUser(data.user);
      setProfile(data.profile);
      return data.user;
    } catch {
      setUser(null);
      setProfile(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  useEffect(() => {
    if (!user) {
      setSocket((prev) => {
        prev?.disconnect();
        return null;
      });
      return;
    }

    const socketUrl = import.meta.env.VITE_SOCKET_URL || undefined;
    const s = io(socketUrl, {
      withCredentials: true,
      transports: ["websocket", "polling"],
      reconnection: true,
    });
    setSocket(s);

    return () => {
      s.disconnect();
    };
  }, [user]);

  const logout = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST" });
    setUser(null);
    setProfile(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, profile, loading, socket, refreshMe, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
