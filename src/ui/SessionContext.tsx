import React, { createContext, useContext, useState, useMemo } from "react";
import type { Session } from "./models";

export type SessionContextType = {
  groups: string[];
  setGroups: React.Dispatch<React.SetStateAction<string[]>>;
  sessions: Session[];
  setSessions: React.Dispatch<React.SetStateAction<Session[]>>;
  activeSessionId: string;
  setActiveSessionId: React.Dispatch<React.SetStateAction<string>>;
  activeSession: Session | null;
  draft: Session;
  setDraft: React.Dispatch<React.SetStateAction<Session>>;
};

const SessionContext = createContext<SessionContextType | null>(null);

function newId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function defaultSessions(): Session[] {
  return [
    {
      id: "demo-1",
      name: "demo",
      group: "",
      authType: "password",
      host: "127.0.0.1",
      port: 22,
      user: "",
      forwardX11: false,
      forwardX11Trusted: false,
      jumpProxy: "",
      localForwards: ""
    }
  ];
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [groups, setGroups] = useState<string[]>([]);
  const [sessions, setSessions] = useState<Session[]>(() => defaultSessions());
  const [activeSessionId, setActiveSessionId] = useState<string>(sessions[0]?.id || "");
  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const [draft, setDraft] = useState<Session>(() => ({
    id: newId(),
    name: "new",
    group: "",
    authType: "password",
    host: "",
    port: 22,
    user: "",
    password: "",
    jumpProxy: "",
    localForwards: ""
  }));

  return (
    <SessionContext.Provider
      value={{
        groups,
        setGroups,
        sessions,
        setSessions,
        activeSessionId,
        setActiveSessionId,
        activeSession,
        draft,
        setDraft
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSessionContext() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSessionContext must be used within SessionProvider");
  return ctx;
}
