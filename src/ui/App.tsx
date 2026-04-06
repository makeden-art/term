import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SavedCommand, Session, Tab } from "./models";
import { TerminalTab } from "./TerminalTab";
import { SftpPanel } from "./SftpPanel";
import { CommandsPanel } from "./CommandsPanel";

function newId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function clampFixedMenuToViewport(el: HTMLElement, x: number, y: number) {
  const pad = 8;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  const rect = el.getBoundingClientRect();
  let left = x;
  let top = y;
  if (left + rect.width > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - rect.width - pad);
  if (top + rect.height > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - rect.height - pad);
  if (left < pad) left = pad;
  if (top < pad) top = pad;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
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

export function App() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    const raw = localStorage.getItem("dmterm:ui:sidebarCollapsed") ?? localStorage.getItem("astraterm:ui:sidebarCollapsed");
    return raw === "1";
  });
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
    subgroup: "",
    authType: "password",
    host: "",
    port: 22,
    user: "",
    password: "",
    jumpProxy: "",
    localForwards: ""
  }));

  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("");
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) || null, [tabs, activeTabId]);
  const [selectedTabIds, setSelectedTabIds] = useState<Record<string, boolean>>({});
  const [dragTabId, setDragTabId] = useState<string>("");
  const [dragWantsMerge, setDragWantsMerge] = useState<boolean>(false);
  const [dragOver, setDragOver] = useState<null | { targetId: string; intent: "split" | "merge" | "before" | "after" }>(null);
  const [toast, setToast] = useState<string>("");
  const [topMenuOpen, setTopMenuOpen] = useState<null | "file" | "edit" | "view" | "window" | "help">(null);
  const [topMenuPos, setTopMenuPos] = useState<null | { x: number; y: number }>(null);
  const [identityCandidates, setIdentityCandidates] = useState<{ path: string; name: string }[]>([]);

  type PersistedTab =
    | { kind: "ssh"; sessionIds: string[] }
    | { kind: "local"; count: number };
  const restoredOnceRef = useRef<boolean>(false);
  const restorePlanRef = useRef<null | { tabs: PersistedTab[]; activeIdx: number }>(null);
  const closedTabsRef = useRef<PersistedTab[]>([]);

  // Load restore plan early (renderer-only). We will restore after config+vault status is known.
  useEffect(() => {
    try {
      const raw = localStorage.getItem("dmterm:ui:restoreTabs") ?? localStorage.getItem("astraterm:ui:restoreTabs");
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;
      const t = Array.isArray((parsed as any).tabs) ? (parsed as any).tabs : [];
      const tabs: PersistedTab[] = t
        .map((x: any) => {
          if (x?.kind === "ssh" && Array.isArray(x.sessionIds) && x.sessionIds.length > 0) {
            return { kind: "ssh", sessionIds: x.sessionIds.filter((y: any) => typeof y === "string" && y) };
          }
          if (x?.kind === "ssh" && typeof x.sessionId === "string" && x.sessionId) return { kind: "ssh", sessionIds: [x.sessionId] };
          if (x?.kind === "local") return { kind: "local", count: Number(x.count) > 0 ? Number(x.count) : 1 };
          return null;
        })
        .filter(Boolean);
      if (tabs.length === 0) return;
      const activeIdx = Number((parsed as any).activeIdx) || 0;
      restorePlanRef.current = { tabs, activeIdx };
    } catch {}
  }, []);

  const chooseIdentity = async (kind: "target" | "jump") => {
    const res = await window.api.sshPickIdentityFile();
    if (!res?.ok || !res.path) return;
    if (kind === "jump") updateActive({ jumpIdentityFile: res.path });
    else updateActive({ identityFile: res.path });
  };

  useEffect(() => {
    (async () => {
      try {
        const res = await window.api.sshListIdentityFiles();
        if (res?.ok && Array.isArray(res.files)) setIdentityCandidates(res.files);
      } catch {}
    })();
  }, []);

  const [showSftp, setShowSftp] = useState<boolean>(() => {
    const raw = localStorage.getItem("dmterm:ui:showSftp") ?? localStorage.getItem("astraterm:ui:showSftp");
    return raw === null ? true : raw === "1";
  });
  const [showSessionSettings, setShowSessionSettings] = useState<boolean>(() => {
    const raw =
      localStorage.getItem("dmterm:ui:showSessionSettings") ?? localStorage.getItem("astraterm:ui:showSessionSettings");
    return raw === null ? true : raw === "1";
  });
  const [showNewSession, setShowNewSession] = useState<boolean>(() => {
    const raw = localStorage.getItem("dmterm:ui:showNewSession") ?? localStorage.getItem("astraterm:ui:showNewSession");
    return raw === null ? true : raw === "1";
  });
  const [showCommandsPanel, setShowCommandsPanel] = useState<boolean>(() => {
    const raw = localStorage.getItem("dmterm:ui:showCommands");
    if (raw !== null) return raw === "1";
    return localStorage.getItem("dmterm:ui:showSnippets") === "1";
  });
  const [savedCommands, setSavedCommands] = useState<SavedCommand[]>(() => {
    const parseList = (raw: string | null): SavedCommand[] => {
      if (!raw) return [];
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
          .filter((x: any) => x && typeof x.id === "string" && typeof x.title === "string" && typeof x.body === "string")
          .map((x: any) => ({
            id: x.id,
            title: x.title,
            body: x.body,
            group: typeof x.group === "string" ? x.group : ""
          }));
      } catch {
        return [];
      }
    };
    const next = parseList(localStorage.getItem("dmterm:commands"));
    if (next.length > 0) return next;
    return parseList(localStorage.getItem("dmterm:snippets"));
  });
  const [commandEditorOpen, setCommandEditorOpen] = useState(false);
  const [commandDraft, setCommandDraft] = useState<{ id?: string; title: string; body: string; group: string }>({
    title: "",
    body: "",
    group: ""
  });
  const [terminalFocusNonce, setTerminalFocusNonce] = useState(0);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    const raw = localStorage.getItem("dmterm:ui:collapsedGroups") ?? localStorage.getItem("astraterm:ui:collapsedGroups");
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed as Record<string, boolean>;
      return {};
    } catch {
      return {};
    }
  });
  const [collapsedSubgroups, setCollapsedSubgroups] = useState<Record<string, boolean>>(() => {
    const raw = localStorage.getItem("dmterm:ui:collapsedSubgroups");
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed as Record<string, boolean>;
      return {};
    } catch {
      return {};
    }
  });
  const [collapsedCommandGroups, setCollapsedCommandGroups] = useState<Record<string, boolean>>(() => {
    const raw = localStorage.getItem("dmterm:ui:collapsedCommandGroups");
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed as Record<string, boolean>;
      return {};
    } catch {
      return {};
    }
  });

  const [localTmuxUi, setLocalTmuxUi] = useState<boolean>(() => localStorage.getItem("dmterm:ui:localTmux") === "1");

  const [screenLockMinutes, setScreenLockMinutes] = useState<number>(() => {
    const raw = localStorage.getItem("dmterm:ui:screenLockMinutes");
    const n = raw == null ? 0 : Number.parseInt(raw, 10);
    return Number.isFinite(n) && n >= 0 ? Math.min(999, n) : 0;
  });

  const [transferMode, setTransferMode] = useState<boolean>(false);
  const [transferSelectedGroups, setTransferSelectedGroups] = useState<Record<string, boolean>>({});
  const [transferSelectedSessions, setTransferSelectedSessions] = useState<Record<string, boolean>>({});
  const [multiMode, setMultiMode] = useState<boolean>(false);
  const [multiSelectedGroups, setMultiSelectedGroups] = useState<Record<string, boolean>>({});
  const [multiSelectedSessions, setMultiSelectedSessions] = useState<Record<string, boolean>>({});

  const [vaultExists, setVaultExists] = useState<boolean>(false);
  const [vaultUnlocked, setVaultUnlocked] = useState<boolean>(false);
  const [vaultModal, setVaultModal] = useState<null | { mode: "setup" | "unlock"; error?: string }>(null);
  const [vaultPw1, setVaultPw1] = useState<string>("");
  const [vaultPw2, setVaultPw2] = useState<string>("");
  const vaultPw1Ref = useRef<HTMLInputElement | null>(null);
  const [idleLockOpen, setIdleLockOpen] = useState<boolean>(false);
  const [idleLockError, setIdleLockError] = useState<string | undefined>(undefined);
  const idleLockOpenRef = useRef(false);
  const vaultUnlockedRef = useRef(false);
  const postIdleUnlockCooldownUntilRef = useRef(0);
  const [changeMasterOpen, setChangeMasterOpen] = useState(false);
  const [masterChangeOld, setMasterChangeOld] = useState("");
  const [masterChangeNew1, setMasterChangeNew1] = useState("");
  const [masterChangeNew2, setMasterChangeNew2] = useState("");
  const [masterChangeError, setMasterChangeError] = useState<string | undefined>(undefined);
  const masterChangeOldRef = useRef<HTMLInputElement | null>(null);
  const [tmuxModal, setTmuxModal] = useState<null | { sessionId: string; base: string; suggested: string }>(null);
  const tmuxNameRef = useRef<HTMLInputElement | null>(null);
  const [sessionMenu, setSessionMenu] = useState<null | { x: number; y: number; sessionId: string }>(null);
  const [groupMenu, setGroupMenu] = useState<null | { x: number; y: number; group: string; subgroup: string | null }>(
    null
  );
  const [confirmModal, setConfirmModal] = useState<null | { title: string; body: string; onYes: () => void }>(null);
  vaultUnlockedRef.current = vaultUnlocked;
  idleLockOpenRef.current = idleLockOpen;

  const onVaultKeyDown = (e: React.KeyboardEvent) => {
    if (!vaultModal) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void onVaultSubmit();
    }
    if (e.key === "Escape" && vaultModal.mode === "unlock") {
      e.preventDefault();
      setVaultModal(null);
      setVaultPw1("");
      setVaultPw2("");
    }
  };

  useEffect(() => {
    if (!vaultModal) return;
    // Focus the password input immediately when the modal opens.
    window.setTimeout(() => {
      try {
        vaultPw1Ref.current?.focus();
        vaultPw1Ref.current?.select();
      } catch {}
    }, 0);
  }, [vaultModal?.mode]);

  useEffect(() => {
    if (!tmuxModal) return;
    window.setTimeout(() => {
      try {
        tmuxNameRef.current?.focus();
        tmuxNameRef.current?.select();
      } catch {}
    }, 0);
  }, [tmuxModal?.sessionId]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:screenLockMinutes", String(screenLockMinutes));
  }, [screenLockMinutes]);

  const screenLockLastInvokeRef = useRef(0);
  useEffect(() => {
    if (screenLockMinutes <= 0 || !vaultExists) return;
    const thresholdSec = screenLockMinutes * 60;
    let locking = false;
    const tick = async () => {
      try {
        if (idleLockOpenRef.current || !vaultUnlockedRef.current || locking) return;
        if (Date.now() < postIdleUnlockCooldownUntilRef.current) return;
        const r = await window.api.screenLockIdleSec();
        if (!r.ok || (r.sec ?? 0) < thresholdSec) return;
        const now = Date.now();
        if (now - screenLockLastInvokeRef.current < 45_000) return;
        locking = true;
        screenLockLastInvokeRef.current = now;
        setVaultModal(null);
        setVaultPw1("");
        setVaultPw2("");
        setIdleLockError(undefined);
        await window.api.vaultLock();
        vaultUnlockedRef.current = false;
        setVaultUnlocked(false);
        setSessions((prev) =>
          prev.map((s) => {
            const next = { ...s };
            delete (next as any).password;
            delete (next as any).jumpPassword;
            delete (next as any).privateKey;
            return next;
          })
        );
        idleLockOpenRef.current = true;
        setIdleLockOpen(true);
      } catch {
        /* ignore */
      } finally {
        locking = false;
      }
    };
    const id = window.setInterval(tick, 20_000);
    void tick();
    return () => window.clearInterval(id);
  }, [screenLockMinutes, vaultExists]);

  useEffect(() => {
    if (!idleLockOpen) return;
    window.setTimeout(() => {
      try {
        vaultPw1Ref.current?.focus();
        vaultPw1Ref.current?.select();
      } catch {
        /* ignore */
      }
    }, 0);
  }, [idleLockOpen]);

  useEffect(() => {
    const onDown = () => {
      setSessionMenu(null);
      setGroupMenu(null);
      setTopMenuOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSessionMenu(null);
        setGroupMenu(null);
        setTopMenuOpen(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // NOTE: multiMode keyboard handler is declared later (after anyMultiSelected/openSelectedAsMux),
  // to avoid TDZ errors from reading deps before initialization.

  const openTopMenu = (menuId: "file" | "edit" | "view" | "window" | "help", el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setTopMenuOpen(menuId);
    setTopMenuPos({ x: Math.round(r.left), y: Math.round(r.bottom) });
  };

  const runMenuCmd = async (cmd: string) => {
    try {
      await window.api.menuCommand({ cmd });
    } catch {}
  };

  const sessionMenuRef = useRef<HTMLDivElement | null>(null);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);
  const sessionSettingsRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!sessionMenu || !sessionMenuRef.current) return;
    clampFixedMenuToViewport(sessionMenuRef.current, sessionMenu.x, sessionMenu.y);
  }, [sessionMenu]);

  useLayoutEffect(() => {
    if (!groupMenu || !groupMenuRef.current) return;
    clampFixedMenuToViewport(groupMenuRef.current, groupMenu.x, groupMenu.y);
  }, [groupMenu]);

  const hydrateSessionSecrets = async (sessionId: string) => {
    if (!sessionId) return;
    const st = await window.api.vaultStatus();
    if (!st?.ok || !st.unlocked) return;
    const s = sessions.find((x) => x.id === sessionId);
    const targetUH = s?.user && s?.host ? `${s.user}@${s.host}`.trim() : "";
    const jumpUH = s?.jumpProxy ? String(s.jumpProxy).trim().split(":")[0] || "" : "";
    const res = await window.api.vaultGetSessionSecrets({
      sessionId,
      targetUserHost: targetUH || undefined,
      jumpUserHost: jumpUH || undefined
    });
    if (!res?.ok || !res.secrets) return;
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId
          ? {
              ...s,
              password: res.secrets?.password || undefined,
              jumpPassword: res.secrets?.jumpPassword || undefined,
              privateKey: res.secrets?.privateKey || undefined
            }
          : s
      )
    );
  };

  const persist = async (nextSessions: Session[], nextGroups = groups) => {
    setSessions(nextSessions);
    setGroups(nextGroups);
    const res = await window.api.configSave({ groups: nextGroups, sessions: nextSessions });
    if (res?.vault) {
      setVaultExists(!!res.vault.exists);
      setVaultUnlocked(!!res.vault.unlocked);
    }
  };

  const insertCommandIntoActiveTerminal = async (body: string) => {
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab?.panes?.length) {
      setToast("Откройте вкладку с терминалом");
      window.setTimeout(() => setToast(""), 2200);
      return;
    }
    const ids = tab.panes.map((p) => p.ptyId).filter(Boolean);
    if (!ids.length) return;
    const targets = tab.layout === "split" ? [ids[0]] : ids;
    const normalized = String(body ?? "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\n/g, "\r");
    const wrapped = `\x1b[200~${normalized}\x1b[201~`;
    try {
      for (const id of targets) await window.api.ptyWrite({ id, data: wrapped });
      setTerminalFocusNonce((n) => n + 1);
    } catch {
      setToast("Не удалось вставить в терминал");
      window.setTimeout(() => setToast(""), 2200);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await window.api.configLoad();
      if (!res?.ok) return;
      if (cancelled) return;
      setGroups(Array.isArray(res.groups) ? res.groups : []);
      setVaultExists(!!res.vault?.exists);
      setVaultUnlocked(!!res.vault?.unlocked);
      // Show vault modal immediately on startup.
      if (!res.vault?.exists) {
        setVaultModal({ mode: "setup" });
      } else if (!res.vault?.unlocked) {
        setVaultModal({ mode: "unlock" });
      }
      if (Array.isArray(res.sessions) && res.sessions.length > 0) {
        const rawSessions = res.sessions as Session[];
        // Normalize legacy fields.
        const normalized = rawSessions.map((s) => {
          const jumpProxy = String((s as any).jumpProxy || "");
          const jumpEnabled = !!((s as any).jumpEnabled || jumpProxy.trim());
          const useTmux = !!(s as any).useTmux;
          const tmuxSession = String((s as any).tmuxSession || "").trim();
          if (!useTmux || !tmuxSession) return { ...s, jumpEnabled };
          const m = tmuxSession.match(/^(dmterm_[0-9a-f]{8})(?:_([0-9]{1,4}))?$/i);
          if (!m?.[1]) return { ...s, jumpEnabled };
          const base = m[1];
          const n = Number(m[2] ?? "") || 0;
          if (n >= 1) return { ...s, jumpEnabled };
          // Convert dmterm_xxxxxxxx or dmterm_xxxxxxxx_0 -> dmterm_xxxxxxxx_1 (or next available)
          const fixed = nextNumberedTmuxName(base);
          return { ...s, tmuxSession: fixed, jumpEnabled };
        });
        setSessions(normalized);
        setActiveSessionId(normalized[0]?.id || "");
        // Persist normalization only if it changed something.
        try {
          const changed = normalized.some(
            (s, i) =>
              String((s as any).tmuxSession || "") !== String((rawSessions[i] as any)?.tmuxSession || "") ||
              !!(s as any).jumpEnabled !== !!(rawSessions[i] as any)?.jumpEnabled
          );
          if (changed) void window.api.configSave({ groups: Array.isArray(res.groups) ? res.groups : [], sessions: normalized });
        } catch {}
        // If vault already unlocked (e.g. in the same app run), hydrate secrets for first session.
        if (res.vault?.unlocked) {
          const firstId = normalized[0]?.id || "";
          if (firstId) void hydrateSessionSecrets(firstId);
        }
        return;
      }

      // Back-compat: migrate localStorage once (if present)
      const raw = localStorage.getItem("astraterm:sessions");
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return;
        const migrated = parsed as Session[];
        setSessions(migrated);
        setActiveSessionId(migrated[0]?.id || "");
        await window.api.configSave({ groups: [], sessions: migrated });
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!activeSessionId) return;
    if (!vaultUnlocked) return;
    void hydrateSessionSecrets(activeSessionId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId, vaultUnlocked]);

  useEffect(() => {
    const unsub = window.api.onSshAutoPassword(({ userHost }) => {
      setToast(userHost ? `Пароль подставлен: ${userHost}` : "Пароль подставлен");
      window.setTimeout(() => setToast(""), 1400);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const unsub = window.api.onAppWarn(({ message }) => {
      if (!message) return;
      setToast(message);
      window.setTimeout(() => setToast(""), 2600);
    });
    return () => unsub();
  }, []);

  async function ensureVaultUnlocked() {
    if (idleLockOpen) return false;
    const st = await window.api.vaultStatus();
    if (!st?.ok) return false;
    setVaultExists(!!st.exists);
    setVaultUnlocked(!!st.unlocked);
    if (!st.exists) {
      setVaultModal({ mode: "setup" });
      return false;
    }
    if (!st.unlocked) {
      setVaultModal({ mode: "unlock" });
      return false;
    }
    return true;
  }

  const onVaultSubmit = async () => {
    if (!vaultModal) return;
    if (vaultModal.mode === "setup") {
      if (!vaultPw1 || vaultPw1.length < 4) {
        setVaultModal({ mode: "setup", error: "Пароль слишком короткий" });
        return;
      }
      if (vaultPw1 !== vaultPw2) {
        setVaultModal({ mode: "setup", error: "Пароли не совпадают" });
        return;
      }
      const res = await window.api.vaultSetup({ password: vaultPw1 });
      if (!res?.ok) {
        setVaultModal({ mode: "setup", error: res?.error || "Ошибка" });
        return;
      }
      setVaultExists(true);
      setVaultUnlocked(true);
      setVaultModal(null);
      setVaultPw1("");
      setVaultPw2("");
      // persist current sessions to write vault blob into config
      await persist(sessions, groups);
      if (activeSessionId) await hydrateSessionSecrets(activeSessionId);
      return;
    }

    const res = await window.api.vaultUnlock({ password: vaultPw1 });
    if (!res?.ok) {
      setVaultModal({ mode: "unlock", error: "Неверный пароль" });
      return;
    }
    setVaultExists(true);
    setVaultUnlocked(true);
    setVaultModal(null);
    setVaultPw1("");
    if (activeSessionId) await hydrateSessionSecrets(activeSessionId);
  };

  const onIdleLockSubmit = async () => {
    if (!idleLockOpen) return;
    const res = await window.api.vaultUnlock({ password: vaultPw1 });
    if (!res?.ok) {
      setIdleLockError("Неверный пароль");
      return;
    }
    setVaultExists(true);
    vaultUnlockedRef.current = true;
    setVaultUnlocked(true);
    idleLockOpenRef.current = false;
    setIdleLockOpen(false);
    setIdleLockError(undefined);
    setVaultPw1("");
    postIdleUnlockCooldownUntilRef.current = Date.now() + 90_000;
    if (activeSessionId) await hydrateSessionSecrets(activeSessionId);
  };

  const onIdleLockKeyDown = (e: React.KeyboardEvent) => {
    if (!idleLockOpen) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void onIdleLockSubmit();
    }
  };

  const onChangeMasterSubmit = async () => {
    if (masterChangeNew1.length < 4) {
      setMasterChangeError("Новый пароль слишком короткий (мин. 4 символа)");
      return;
    }
    if (masterChangeNew1 !== masterChangeNew2) {
      setMasterChangeError("Новый пароль и повтор не совпадают");
      return;
    }
    const res = await window.api.vaultChangePassword({ oldPassword: masterChangeOld, newPassword: masterChangeNew1 });
    if (!res?.ok) {
      const err = res?.error || "";
      setMasterChangeError(
        err.includes("bad old") || err.includes("bad old password") ? "Неверный текущий пароль" : err || "Ошибка смены пароля"
      );
      return;
    }
    setChangeMasterOpen(false);
    setMasterChangeOld("");
    setMasterChangeNew1("");
    setMasterChangeNew2("");
    setMasterChangeError(undefined);
    setToast("Мастер‑ключ обновлён");
    window.setTimeout(() => setToast(""), 1800);
  };

  const onChangeMasterKeyDown = (e: React.KeyboardEvent) => {
    if (!changeMasterOpen) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void onChangeMasterSubmit();
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setChangeMasterOpen(false);
      setMasterChangeError(undefined);
      setMasterChangeOld("");
      setMasterChangeNew1("");
      setMasterChangeNew2("");
    }
  };

  useEffect(() => {
    if (!changeMasterOpen) return;
    window.setTimeout(() => {
      try {
        masterChangeOldRef.current?.focus();
        masterChangeOldRef.current?.select();
      } catch {
        /* ignore */
      }
    }, 0);
  }, [changeMasterOpen]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:showSftp", showSftp ? "1" : "0");
  }, [showSftp]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:showSessionSettings", showSessionSettings ? "1" : "0");
  }, [showSessionSettings]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:showNewSession", showNewSession ? "1" : "0");
  }, [showNewSession]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:showCommands", showCommandsPanel ? "1" : "0");
  }, [showCommandsPanel]);

  useEffect(() => {
    try {
      localStorage.setItem("dmterm:commands", JSON.stringify(savedCommands));
    } catch {
      /* ignore */
    }
  }, [savedCommands]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:collapsedGroups", JSON.stringify(collapsedGroups));
  }, [collapsedGroups]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:collapsedSubgroups", JSON.stringify(collapsedSubgroups));
  }, [collapsedSubgroups]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:collapsedCommandGroups", JSON.stringify(collapsedCommandGroups));
  }, [collapsedCommandGroups]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:sidebarCollapsed", sidebarCollapsed ? "1" : "0");
  }, [sidebarCollapsed]);

  const addSession = () => {
    const newSessionId = newId();
    const draftTargetUH = draft.user && draft.host ? `${draft.user}@${draft.host}`.trim() : "";
    const draftJumpUH = draft.jumpProxy ? String(draft.jumpProxy).trim().split(":")[0] || "" : "";
    const draftTargetPw = String(draft.password || "");

    const s: Session = { ...draft, id: newSessionId };
    // Never store secrets in the session object (renderer state / config).
    delete (s as any).password;
    delete (s as any).jumpPassword;
    delete (s as any).privateKey;
    const next = [s, ...sessions];
    const nextGroups = s.group && !groups.includes(s.group) ? [s.group, ...groups] : groups;
    void persist(next, nextGroups);
    setActiveSessionId(s.id);

    // If user entered a target password in "New session", persist it to vault creds.
    if (vaultUnlocked && draftTargetUH && draftTargetPw) {
      void window.api.vaultSetSessionSecrets({
        sessionId: newSessionId,
        targetUserHost: draftTargetUH,
        jumpUserHost: draftJumpUH || undefined,
        password: draftTargetPw
      });
    }

    // Clear secrets in draft input after adding.
    setDraft((d) => ({ ...d, password: "" }));
  };

  const updateActive = (patch: Partial<Session>) => {
    if (!activeSession) return;
    const next = sessions.map((s) => (s.id === activeSession.id ? { ...s, ...patch } : s));
    const g = patch.group;
    const nextGroups = g && !groups.includes(g) ? [g, ...groups] : groups;
    void persist(next, nextGroups);

    // Secrets are stored only in vault (main-process). Update them explicitly.
    if (vaultUnlocked && (patch.password !== undefined || patch.jumpPassword !== undefined || patch.privateKey !== undefined)) {
      void window.api.vaultSetSessionSecrets({
        sessionId: activeSession.id,
        targetUserHost: targetUserHost || undefined,
        jumpUserHost: jumpUserHost || undefined,
        ...(patch.password !== undefined ? { password: patch.password || "" } : {}),
        ...(patch.jumpPassword !== undefined ? { jumpPassword: patch.jumpPassword || "" } : {}),
        ...(patch.privateKey !== undefined ? { privateKey: patch.privateKey || "" } : {})
      });
    }
  };

  const targetUserHost = useMemo(() => {
    if (!activeSession?.user || !activeSession?.host) return "";
    return `${activeSession.user}@${activeSession.host}`.trim();
  }, [activeSession?.user, activeSession?.host]);

  const jumpUserHost = useMemo(() => {
    const jp = String(activeSession?.jumpProxy || "").trim();
    if (!jp) return "";
    // jumpProxy expected like user@host[:port]
    const noPort = jp.split(":")[0] || "";
    return noPort;
  }, [activeSession?.jumpProxy]);

  const sanitizeTmuxName = (name: string, fallback: string) => {
    const raw = String(name || "").trim();
    const base = raw || String(fallback || "").trim() || "astraterm";
    const cleaned = base.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 64);
    return cleaned || "astraterm";
  };

  const nextNumberedTmuxName = (base: string) => {
    const safeBase = sanitizeTmuxName(base, "dmterm");
    let maxN = 0;
    for (const s of sessions) {
      const nm = String(s.tmuxSession || "").trim();
      const m = nm.match(new RegExp(`^${safeBase.replace(/[-/\\\\^$*+?.()|[\\]{}]/g, "\\\\$&")}_([0-9]{1,4})$`));
      if (m?.[1]) maxN = Math.max(maxN, Number(m[1]) || 0);
    }
    const n = Math.max(1, maxN + 1);
    return `${safeBase}_${n}`;
  };

  const defaultTmuxNameFor = (s: { id?: string; tmuxSession?: string }) => {
    // If user provided a session name, keep it.
    if (String(s.tmuxSession || "").trim()) return sanitizeTmuxName(String(s.tmuxSession || ""), "dmterm");
    // Otherwise generate a numbered name starting at _1.
    const base = s.id ? `dmterm_${String(s.id).slice(-8)}` : "dmterm";
    return nextNumberedTmuxName(base);
  };

  const effectiveTmuxName = useMemo(() => {
    if (!activeSession?.useTmux) return "";
    return defaultTmuxNameFor(activeSession);
  }, [activeSession?.useTmux, activeSession?.tmuxSession, activeSession?.id]);

  const removeActiveSession = () => {
    if (!activeSession) return;
    const next = sessions.filter((s) => s.id !== activeSession.id);
    void persist(next);
    setActiveSessionId(next[0]?.id || "");
  };

  const duplicateSession = (sessionId: string) => {
    const src = sessions.find((s) => s.id === sessionId);
    if (!src) return;
    const copyId = newId();
    const baseName = (src.name || src.host || "session").trim();
    const copy: Session = {
      ...src,
      id: copyId,
      name: `${baseName} (copy)`
    };
    // Never duplicate secrets into session objects/config.
    delete (copy as any).password;
    delete (copy as any).jumpPassword;
    delete (copy as any).privateKey;
    const next = [copy, ...sessions];
    const nextGroups = copy.group && !groups.includes(copy.group) ? [copy.group, ...groups] : groups;
    void persist(next, nextGroups);
    setActiveSessionId(copyId);
  };

  const deleteSessionById = (sessionId: string) => {
    const src = sessions.find((s) => s.id === sessionId);
    if (!src) return;
    const next = sessions.filter((s) => s.id !== sessionId);
    void persist(next);
    if (activeSessionId === sessionId) setActiveSessionId(next[0]?.id || "");
  };

  const setSessionTmuxEnabled = (sessionId: string, enabled: boolean) => {
    const src = sessions.find((s) => s.id === sessionId);
    if (!src) return;
    const tmuxSession = enabled ? (src.tmuxSession?.trim() ? src.tmuxSession : defaultTmuxNameFor(src)) : src.tmuxSession;
    const next = sessions.map((s) => (s.id === sessionId ? { ...s, useTmux: enabled, tmuxSession } : s));
    void persist(next);
  };

  const openSshTabForSession = async (session: Session | null) => {
    if (!session?.host) return;
    // If session expects password auth, require unlocked vault to avoid prompting inside ssh.
    if ((session.authType ?? "password") === "password") {
      const ok = await ensureVaultUnlocked();
      if (!ok) return;
    }
    if (session.useTmux && !String(session.tmuxSession || "").trim()) {
      const base = `dmterm_${String(session.id).slice(-8)}`;
      setTmuxModal({ sessionId: session.id, base, suggested: nextNumberedTmuxName(base) });
      return;
    }
    const res = await window.api.ptyStart({
      cols: 120,
      rows: 30,
      session: {
        kind: "ssh",
        id: session.id,
        authType: session.authType ?? "password",
        host: session.host,
        port: session.port,
        user: session.user,
        identityFile: session.identityFile,
        forwardX11: session.forwardX11,
        forwardX11Trusted: session.forwardX11Trusted,
        jumpProxy: session.jumpProxy,
        localForwards: session.localForwards,
        useTmux: !!session.useTmux,
        tmuxSession: session.tmuxSession || ""
      }
    });
    const tab: Tab = {
      id: newId(),
      title: session.name || session.host,
      panes: [{ ptyId: res.id, title: session.name || session.host, sessionId: session.id }]
    };
    setTabs((t) => [tab, ...t]);
    setActiveTabId(tab.id);
  };

  const openSshTab = async () => {
    await openSshTabForSession(activeSession);
  };

  const openLocalTab = async () => {
    const useTmux = localTmuxUi;
    const res = await window.api.ptyStart({
      cols: 120,
      rows: 30,
      ...(useTmux ? { session: { kind: "local", useTmux: true, tmuxSession: "dmterm_local" } } : {})
    });
    const tab: Tab = {
      id: newId(),
      title: useTmux ? "Local (tmux)" : "Local",
      panes: [{ ptyId: res.id, title: useTmux ? "Local (tmux)" : "Local" }]
    };
    setTabs((t) => [tab, ...t]);
    setActiveTabId(tab.id);
  };

  // Persist open tabs so we can restore them on next launch.
  useEffect(() => {
    try {
      const persistedTabs: PersistedTab[] = tabs
        .map((t) => {
          const sids = (t.panes || []).map((p) => p.sessionId).filter(Boolean) as string[];
          if (sids.length > 0) return { kind: "ssh", sessionIds: sids } as const;
          return { kind: "local", count: Math.max(1, (t.panes || []).length) } as const;
        })
        .filter(Boolean);
      if (persistedTabs.length === 0) {
        localStorage.removeItem("dmterm:ui:restoreTabs");
        return;
      }
      const activeIdx = Math.max(0, tabs.findIndex((t) => t.id === activeTabId));
      localStorage.setItem(
        "dmterm:ui:restoreTabs",
        JSON.stringify({
          v: 1,
          tabs: persistedTabs,
          activeIdx
        })
      );
    } catch {}
  }, [tabs, activeTabId]);

  // Restore tabs once after sessions are loaded and vault is unlocked (if needed).
  useEffect(() => {
    if (restoredOnceRef.current) return;
    const plan = restorePlanRef.current;
    if (!plan) return;
    if (tabs.length > 0) return; // don't clobber if user already opened something

    // If there is any SSH tab to restore, require unlocked vault (so password auth can autofill).
    const needsVault = plan.tabs.some((t) => t.kind === "ssh");
    if (needsVault && !vaultUnlocked) return;

    restoredOnceRef.current = true;
    (async () => {
      const newTabs: Tab[] = [];
      for (const pt of plan.tabs) {
        if (pt.kind === "local") {
          const panes: Tab["panes"] = [];
          for (let i = 0; i < (pt.count || 1); i++) {
            // eslint-disable-next-line no-await-in-loop
            const res = await window.api.ptyStart({ cols: 120, rows: 30 });
            panes.push({ ptyId: res.id, title: "Local" });
          }
          newTabs.push({ id: newId(), title: panes.map((p) => p.title).join(" * "), layout: "mux", panes });
          continue;
        }
        const panes: Tab["panes"] = [];
        for (const sid of pt.sessionIds || []) {
          const s = sessions.find((x) => x.id === sid) || null;
          if (!s) continue;
          // eslint-disable-next-line no-await-in-loop
          const res = await window.api.ptyStart({
            cols: 120,
            rows: 30,
            session: {
              kind: "ssh",
              id: s.id,
              authType: s.authType ?? "password",
              host: s.host,
              port: s.port,
              user: s.user,
              identityFile: s.identityFile,
              forwardX11: s.forwardX11,
              forwardX11Trusted: s.forwardX11Trusted,
              jumpProxy: s.jumpProxy,
              localForwards: s.localForwards,
              useTmux: !!s.useTmux,
              tmuxSession: s.tmuxSession || ""
            }
          });
          panes.push({ ptyId: res.id, title: s.name || s.host, sessionId: s.id });
        }
        if (panes.length === 0) continue;
        newTabs.push({ id: newId(), title: panes.map((p) => p.title).join(" * "), layout: "mux", panes });
      }
      if (newTabs.length === 0) return;
      setTabs(newTabs);
      const idx = Math.max(0, Math.min(newTabs.length - 1, plan.activeIdx || 0));
      setActiveTabId(newTabs[idx]?.id || "");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, vaultUnlocked, tabs.length]);

  const closeTab = async (tabId: string) => {
    const t = tabs.find((x) => x.id === tabId);
    if (t) {
      // Remember for Ctrl+Shift+T restore (browser-like).
      const sids = (t.panes || []).map((p) => p.sessionId).filter(Boolean) as string[];
      if (sids.length > 0) closedTabsRef.current.unshift({ kind: "ssh", sessionIds: sids });
      else closedTabsRef.current.unshift({ kind: "local", count: Math.max(1, (t.panes || []).length) });
      closedTabsRef.current = closedTabsRef.current.slice(0, 25);
    }
    if (t && (t.panes || []).length > 1) {
      // Unmerge: split into separate tabs, keep PTYs alive.
      const rest = tabs.filter((x) => x.id !== tabId);
      const splitTabs = (t.panes || []).map((p) => ({ id: newId(), title: p.title, panes: [p] }));
      const next = [...splitTabs, ...rest];
      setTabs(next);
      setActiveTabId(splitTabs[0]?.id || rest[0]?.id || "");
      return;
    }
    if (t) for (const p of t.panes || []) await window.api.ptyKill({ id: p.ptyId });
    const next = tabs.filter((x) => x.id !== tabId);
    setTabs(next);
    if (activeTabId === tabId) setActiveTabId(next[0]?.id || "");
  };

  const restoreClosedTab = async () => {
    const pt = closedTabsRef.current.shift();
    if (!pt) return;
    if (pt.kind === "local") {
      await openLocalTab();
      return;
    }
    const s = sessions.find((x) => x.id === pt.sessionId) || null;
    if (!s) return;
    setActiveSessionId(s.id);
    await openSshTabForSession(s);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = String(e.key || "").toLowerCase();
      const isRestore = (e.ctrlKey || e.metaKey) && e.shiftKey && key === "t";
      if (!isRestore) return;
      e.preventDefault();
      void restoreClosedTab();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions]);

  const moveTab = (fromId: string, toIndex: number) => {
    setTabs((prev) => {
      const fromIdx = prev.findIndex((t) => t.id === fromId);
      if (fromIdx < 0) return prev;
      const next = prev.slice();
      const [item] = next.splice(fromIdx, 1);
      const idx = Math.max(0, Math.min(next.length, toIndex));
      next.splice(idx, 0, item);
      return next;
    });
  };

  const onTabDragStart = (e: React.DragEvent, tabId: string) => {
    setDragTabId(tabId);
    setDragWantsMerge(!!(e.ctrlKey || e.metaKey));
    setDragOver(null);
    try {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", tabId);
      // Required by some Chromium builds to start drag.
      e.dataTransfer.setDragImage(e.currentTarget as Element, 10, 10);
    } catch {}
  };

  const onTabDragEnd = () => {
    setDragTabId("");
    setDragWantsMerge(false);
    setDragOver(null);
  };

  const tabIntentFromEvent = (e: React.DragEvent) => {
    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const ratio = rect.width ? x / rect.width : 0.5;
    if (ratio < 0.25) return "before" as const;
    if (ratio > 0.75) return "after" as const;
    // Center area: split by default. Merge only if drag started with Ctrl/Cmd.
    return dragWantsMerge ? ("merge" as const) : ("split" as const);
  };

  const onTabDragOver = (e: React.DragEvent, tabId: string) => {
    e.preventDefault();
    if (!dragTabId || dragTabId === tabId) return;
    const intent = tabIntentFromEvent(e);
    setDragOver({ targetId: tabId, intent });
  };

  const onTabDrop = (e: React.DragEvent, tabId: string) => {
    e.preventDefault();
    const fromId = dragTabId || e.dataTransfer.getData("text/plain");
    if (!fromId || fromId === tabId) return;
    const intent = dragOver?.targetId === tabId ? dragOver.intent : tabIntentFromEvent(e);

    if (intent === "merge") {
      // Ctrl/Cmd+drop: mux (broadcast) tab, titles separated by "*".
      setTabs((prev) => {
        const from = prev.find((t) => t.id === fromId);
        const to = prev.find((t) => t.id === tabId);
        if (!from || !to) return prev;

        const selected = Object.keys(selectedTabIds).filter((k) => selectedTabIds[k]);
        const mergeIds = new Set<string>([fromId, tabId, ...selected]);
        const tabsToMerge = prev.filter((t) => mergeIds.has(t.id));
        const keep = prev.filter((t) => !mergeIds.has(t.id));
        const panes = tabsToMerge.flatMap((t) => t.panes || []);
        const title = panes.map((p) => p.title).join(" * ");
        const merged: Tab = { id: newId(), title, layout: "mux", panes };
        setActiveTabId(merged.id);
        setSelectedTabIds({});
        return [merged, ...keep];
      });
    } else if (intent === "split") {
      // Plain drop: split tab (no broadcast), titles separated by "|".
      setTabs((prev) => {
        const from = prev.find((t) => t.id === fromId);
        const to = prev.find((t) => t.id === tabId);
        if (!from || !to) return prev;

        const splitIds = new Set<string>([fromId, tabId]);
        const tabsToSplit = prev.filter((t) => splitIds.has(t.id));
        const keep = prev.filter((t) => !splitIds.has(t.id));
        const panes = tabsToSplit.flatMap((t) => t.panes || []);
        const title = panes.map((p) => p.title).join(" | ");
        const splitTab: Tab = { id: newId(), title, layout: "split", panes };
        setActiveTabId(splitTab.id);
        setSelectedTabIds({});
        return [splitTab, ...keep];
      });
    } else {
      const targetIdx = tabs.findIndex((t) => t.id === tabId);
      if (targetIdx >= 0) moveTab(fromId, intent === "before" ? targetIdx : targetIdx + 1);
    }

    setDragTabId("");
    setDragWantsMerge(false);
    setDragOver(null);
  };

  const groupedSessions = useMemo(() => {
    const byGroup = new Map<string, Session[]>();
    for (const s of sessions) {
      const g = (s.group || "").trim() || "Без группы";
      const list = byGroup.get(g) || [];
      list.push(s);
      byGroup.set(g, list);
    }
    const groupKeys = [...byGroup.keys()].sort((a, b) => {
      if (a === "Без группы") return 1;
      if (b === "Без группы") return -1;
      return a.localeCompare(b, "ru");
    });

    return groupKeys.map((g) => {
      const items = (byGroup.get(g) || []).slice();
      const bySub = new Map<string, Session[]>();
      for (const s of items) {
        const sg = (s.subgroup || "").trim() || "";
        const key = sg || "__root__";
        const list = bySub.get(key) || [];
        list.push(s);
        bySub.set(key, list);
      }
      const subKeys = [...bySub.keys()].sort((a, b) => {
        if (a === "__root__") return -1;
        if (b === "__root__") return 1;
        return a.localeCompare(b, "ru");
      });
      return {
        group: g,
        subgroups: subKeys.map((k) => ({
          subgroup: k === "__root__" ? "" : k,
          items: (bySub.get(k) || []).sort((a, b) => (a.name || a.host).localeCompare(b.name || b.host, "ru"))
        }))
      };
    });
  }, [sessions]);

  const setGroupSelected = (group: string, on: boolean) => {
    setTransferSelectedGroups((m) => ({ ...m, [group]: on }));
    const ids = groupedSessions
      .find((g) => g.group === group)
      ?.subgroups.flatMap((sg) => sg.items.map((s) => s.id)) || [];
    if (ids.length === 0) return;
    setTransferSelectedSessions((m) => {
      const next = { ...m };
      for (const id of ids) next[id] = on;
      return next;
    });
  };

  const setMultiGroupSelected = (group: string, on: boolean) => {
    setMultiSelectedGroups((m) => ({ ...m, [group]: on }));
    const ids =
      groupedSessions.find((g) => g.group === group)?.subgroups.flatMap((sg) => sg.items.map((s) => s.id)) || [];
    if (ids.length === 0) return;
    setMultiSelectedSessions((m) => {
      const next = { ...m };
      for (const id of ids) next[id] = on;
      return next;
    });
  };

  const sessionsInGroupScope = (group: string, subgroup: string | null): Session[] => {
    return sessions.filter((s) => {
      const g = (s.group || "").trim() || "Без группы";
      const sg = (s.subgroup || "").trim() || "";
      if (g !== group) return false;
      if (subgroup === null) return true;
      return sg === subgroup;
    });
  };

  /** Отдельная вкладка на каждую сессию (как раньше по ПКМ на группе). */
  const openAllInGroup = async (group: string, subgroup: string | null) => {
    const targets = sessionsInGroupScope(group, subgroup);
    if (targets.length === 0) return;
    const needsVault = targets.some((s) => (s.authType ?? "password") === "password");
    if (needsVault) {
      const ok = await ensureVaultUnlocked();
      if (!ok) return;
    }
    for (const s of targets) {
      // eslint-disable-next-line no-await-in-loop
      await openSshTabForSession(s);
      // small delay to avoid overwhelming ssh prompts
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => window.setTimeout(r, 120));
    }
  };

  /** Одна вкладка mux: все SSH сессии группы/подгруппы, broadcast вводом. */
  const openGroupAsMux = async (group: string, subgroup: string | null) => {
    const targets = sessionsInGroupScope(group, subgroup).filter((s) => s.host);
    if (targets.length === 0) return;
    const needsVault = targets.some((s) => (s.authType ?? "password") === "password");
    if (needsVault) {
      const ok = await ensureVaultUnlocked();
      if (!ok) return;
    }
    const panes: Tab["panes"] = [];
    for (const session of targets) {
      const tmuxSession =
        session.useTmux && !String(session.tmuxSession || "").trim()
          ? defaultTmuxNameFor(session)
          : session.tmuxSession || "";
      // eslint-disable-next-line no-await-in-loop
      const res = await window.api.ptyStart({
        cols: 120,
        rows: 30,
        session: {
          kind: "ssh",
          id: session.id,
          authType: session.authType ?? "password",
          host: session.host,
          port: session.port,
          user: session.user,
          identityFile: session.identityFile,
          forwardX11: session.forwardX11,
          forwardX11Trusted: session.forwardX11Trusted,
          jumpProxy: session.jumpProxy,
          localForwards: session.localForwards,
          useTmux: !!session.useTmux,
          tmuxSession
        }
      });
      panes.push({ ptyId: res.id, title: session.name || session.host, sessionId: session.id });
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => window.setTimeout(r, 120));
    }
    if (panes.length === 0) return;
    const tab: Tab = {
      id: newId(),
      title: panes.map((p) => p.title).join(" * "),
      layout: "mux",
      panes
    };
    setTabs((t) => [tab, ...t]);
    setActiveTabId(tab.id);
  };

  const anyTransferSelected = useMemo(() => {
    return Object.values(transferSelectedGroups).some(Boolean) || Object.values(transferSelectedSessions).some(Boolean);
  }, [transferSelectedGroups, transferSelectedSessions]);

  const anyMultiSelected = useMemo(() => {
    return Object.values(multiSelectedGroups).some(Boolean) || Object.values(multiSelectedSessions).some(Boolean);
  }, [multiSelectedGroups, multiSelectedSessions]);

  const startTransferMode = () => {
    setTransferMode(true);
    setTransferSelectedGroups({});
    setTransferSelectedSessions({});
  };

  const cancelTransferMode = () => {
    setTransferMode(false);
    setTransferSelectedGroups({});
    setTransferSelectedSessions({});
  };

  const startMultiMode = () => {
    setMultiMode(true);
    setMultiSelectedGroups({});
    setMultiSelectedSessions({});
  };

  const cancelMultiMode = () => {
    setMultiMode(false);
    setMultiSelectedGroups({});
    setMultiSelectedSessions({});
  };

  const openSelectedAsMux = async () => {
    const selectedSessionIds = new Set<string>();
    for (const [id, on] of Object.entries(multiSelectedSessions)) if (on) selectedSessionIds.add(id);
    for (const [g, on] of Object.entries(multiSelectedGroups)) {
      if (!on) continue;
      const items = groupedSessions.find((x) => x.group === g)?.items || [];
      for (const s of items) selectedSessionIds.add(s.id);
    }
    const targets = sessions.filter((s) => selectedSessionIds.has(s.id)).filter((s) => s.host);
    if (targets.length === 0) return;

    const needsVault = targets.some((s) => (s.authType ?? "password") === "password");
    if (needsVault) {
      const ok = await ensureVaultUnlocked();
      if (!ok) return;
    }
    const panes: Tab["panes"] = [];
    for (const session of targets) {
      const tmuxSession =
        session.useTmux && !String(session.tmuxSession || "").trim() ? defaultTmuxNameFor(session) : session.tmuxSession || "";
      // eslint-disable-next-line no-await-in-loop
      const res = await window.api.ptyStart({
        cols: 120,
        rows: 30,
        session: {
          kind: "ssh",
          id: session.id,
          authType: session.authType ?? "password",
          host: session.host,
          port: session.port,
          user: session.user,
          identityFile: session.identityFile,
          forwardX11: session.forwardX11,
          forwardX11Trusted: session.forwardX11Trusted,
          jumpProxy: session.jumpProxy,
          localForwards: session.localForwards,
          useTmux: !!session.useTmux,
          tmuxSession
        }
      });
      panes.push({ ptyId: res.id, title: session.name || session.host, sessionId: session.id });
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => window.setTimeout(r, 120));
    }
    if (panes.length === 0) return;
    const tab: Tab = { id: newId(), title: panes.map((p) => p.title).join(" * "), layout: "mux", panes };
    setTabs((t) => [tab, ...t]);
    setActiveTabId(tab.id);
    cancelMultiMode();
  };

  useEffect(() => {
    if (!multiMode) return;
    const shouldIgnore = () => {
      const el = document.activeElement as any;
      const tag = String(el?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      if (el?.isContentEditable) return true;
      return false;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelMultiMode();
        return;
      }
      if (e.key === "Enter") {
        if (shouldIgnore()) return;
        if (!anyMultiSelected) return;
        e.preventDefault();
        e.stopPropagation();
        void openSelectedAsMux();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [multiMode, anyMultiSelected]);

  const doExportSelected = async () => {
    const selectedSessionIds = new Set<string>();
    for (const [id, on] of Object.entries(transferSelectedSessions)) if (on) selectedSessionIds.add(id);

    const selectedGroups = new Set<string>();
    for (const [g, on] of Object.entries(transferSelectedGroups)) if (on) selectedGroups.add(g);

    for (const g of selectedGroups) {
      const items = groupedSessions.find((x) => x.group === g)?.items || [];
      for (const s of items) selectedSessionIds.add(s.id);
    }

    const exportSessions = sessions
      .filter((s) => selectedSessionIds.has(s.id))
      .map((s) => {
        const out: any = { ...s };
        delete out.password;
        delete out.privateKey;
        return out;
      });

    const exportGroups = [...new Set(exportSessions.map((s) => (s.group || "").trim() || "Без группы"))]
      .filter((g) => g !== "Без группы")
      .sort((a, b) => a.localeCompare(b, "ru"));

    const payload = {
      kind: "astraterm-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      groups: exportGroups,
      sessions: exportSessions
    };

    const res = await window.api.transferExport({
      data: payload,
      defaultName: `astraterm-export-${new Date().toISOString().slice(0, 10)}.json`
    });
    if (res?.ok) cancelTransferMode();
  };

  const doImport = async () => {
    const res = await window.api.transferImport();
    if (!res?.ok || !res.data) return;
    const data = res.data;
    if (!data || data.kind !== "astraterm-export" || !Array.isArray(data.sessions)) return;

    const existingIds = new Set(sessions.map((s) => s.id));
    const makeId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const importedSessions: Session[] = (data.sessions as any[]).map((s) => {
      const id = !s?.id || existingIds.has(String(s.id)) ? makeId() : String(s.id);
      existingIds.add(id);
      return {
        id,
        name: String(s?.name || ""),
        group: typeof s?.group === "string" ? s.group : "",
        authType: s?.authType === "privateKey" ? "privateKey" : "password",
        host: String(s?.host || ""),
        port: typeof s?.port === "number" ? s.port : 22,
        user: typeof s?.user === "string" ? s.user : "",
        identityFile: typeof s?.identityFile === "string" ? s.identityFile : undefined,
        jumpIdentityFile: typeof s?.jumpIdentityFile === "string" ? s.jumpIdentityFile : undefined,
        forwardX11: !!s?.forwardX11,
        forwardX11Trusted: !!s?.forwardX11Trusted,
        jumpProxy: typeof s?.jumpProxy === "string" ? s.jumpProxy : "",
        jumpEnabled: !!(String(s?.jumpProxy || "").trim() || s?.jumpEnabled),
        localForwards: typeof s?.localForwards === "string" ? s.localForwards : ""
      };
    });

    const nextSessions = [...sessions, ...importedSessions];
    const nextGroups = [...new Set([...groups, ...importedSessions.map((s) => (s.group || "").trim()).filter(Boolean)])];
    await persist(nextSessions, nextGroups);
  };

  const exportCommandsBundle = async () => {
    const payload = {
      kind: "dmterm-commands",
      version: 1,
      exportedAt: new Date().toISOString(),
      commands: savedCommands.map((c) => ({
        title: c.title,
        body: c.body,
        group: (c.group || "").trim()
      }))
    };
    await window.api.transferExport({
      data: payload,
      defaultName: `dmterm-commands-${new Date().toISOString().slice(0, 10)}.json`
    });
  };

  const importCommandsBundle = async () => {
    const res = await window.api.transferImport();
    if (!res?.ok || !res.data) return;
    const d = res.data;
    if (d.kind !== "dmterm-commands" || !Array.isArray(d.commands)) {
      setToast("Нужен файл команд DMTerm (dmterm-commands)");
      window.setTimeout(() => setToast(""), 2400);
      return;
    }
    const imported: SavedCommand[] = (d.commands as any[])
      .map((x) => ({
        id: newId(),
        title: String(x?.title || "").trim(),
        body: String(x?.body || ""),
        group: typeof x?.group === "string" ? x.group.trim() : ""
      }))
      .filter((x) => x.title);
    if (!imported.length) {
      setToast("В файле нет команд с названием");
      window.setTimeout(() => setToast(""), 2200);
      return;
    }
    setSavedCommands((prev) => [...prev, ...imported]);
    setToast(`Импортировано команд: ${imported.length}`);
    window.setTimeout(() => setToast(""), 2200);
  };

  const compactGrouped = useMemo(() => {
    const toMini = (s: Session) => {
      const label = (s.name || s.host || "?").trim();
      const cleaned = label.replace(/[^a-zA-Z0-9а-яА-Я]+/g, " ").trim();
      const parts = cleaned.split(/\s+/).filter(Boolean);
      const abbrRaw =
        parts.length >= 2
          ? `${parts[0][0] || ""}${parts[1][0] || ""}`
          : (cleaned.slice(0, 3) || label.slice(0, 3) || "?");
      const abbr = abbrRaw.toUpperCase().slice(0, 3) || "?";
      const short = label.length > 12 ? `${label.slice(0, 12)}…` : label;
      return { s, abbr, short };
    };

    return groupedSessions.map((g) => ({
      group: g.group,
      collapsed: !!collapsedGroups[g.group],
      subgroups: (g.subgroups || []).map((sg) => {
        const key = `${g.group}::${sg.subgroup || ""}`;
        const isRoot = !String(sg.subgroup || "").trim();
        const collapsed = isRoot ? false : !!collapsedSubgroups[key];
        return {
          subgroup: sg.subgroup || "",
          isRoot,
          collapsed,
          key,
          items: (sg.items || []).map(toMini)
        };
      })
    }));
  }, [groupedSessions, collapsedGroups, collapsedSubgroups]);

  return (
    <div className={`app ${sidebarCollapsed ? "sidebarCollapsed" : ""}`}>
      {toast ? <div className="toast">{toast}</div> : null}
      <div className="topMenuBar" role="menubar" aria-label="Application menu">
        {(["file", "edit", "view", "window", "help"] as const).map((id) => (
          <button
            key={id}
            className={`topMenuBtn ${topMenuOpen === id ? "open" : ""}`}
            onMouseDown={(e) => {
              // mousedown feels closer to native menubar
              e.preventDefault();
              e.stopPropagation();
              const el = e.currentTarget as HTMLElement;
              openTopMenu(id, el);
            }}
          >
            {id === "file" ? "File" : id === "edit" ? "Edit" : id === "view" ? "View" : id === "window" ? "Window" : "Help"}
          </button>
        ))}
      </div>
      {topMenuOpen && topMenuPos ? (
        <div
          className="topMenuDropdown"
          style={{ left: topMenuPos.x, top: topMenuPos.y }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {topMenuOpen === "file" ? (
            <>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("app:quit"))}>
                Quit
              </button>
            </>
          ) : topMenuOpen === "edit" ? (
            <>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:undo"))}>
                Undo
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:redo"))}>
                Redo
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:cut"))}>
                Cut
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:copy"))}>
                Copy
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:paste"))}>
                Paste
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:selectAll"))}>
                Select all
              </button>
            </>
          ) : topMenuOpen === "view" ? (
            <>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:reload"))}>
                Reload
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:forceReload"))}>
                Force reload
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:toggleDevTools"))}>
                Toggle DevTools
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:resetZoom"))}>
                Reset zoom
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:zoomIn"))}>
                Zoom in
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:zoomOut"))}>
                Zoom out
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:toggleFullscreen"))}>
                Toggle fullscreen
              </button>
            </>
          ) : topMenuOpen === "window" ? (
            <>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("window:minimize"))}>
                Minimize
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("window:close"))}>
                Close
              </button>
            </>
          ) : (
            <>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("help:about"))}>
                About DMTerm
              </button>
            </>
          )}
        </div>
      ) : null}
      <div className="topHoverExit" title="Выйти из полноэкранного/развернутого режима">
        <button className="iconBtn exitBtn" onClick={() => void window.api.windowExitFullscreen()} aria-label="Выйти из полноэкранного режима">
          <span className="icon">×</span>
        </button>
      </div>
      {vaultModal ? (
        <div className="modalOverlay">
          <div className="modal">
            <div className="modalTitle">
              <b>{vaultModal.mode === "setup" ? "Создать хранилище (мастер‑пароль)" : "Разблокировать хранилище"}</b>
              <span className="muted" style={{ fontSize: 12 }}>
                {vaultModal.mode === "setup" ? "пароли/ключи будут шифроваться" : "нужно для паролей/ключей"}
              </span>
            </div>
            <div className="row">
              <div className="field">
                <label>{vaultModal.mode === "setup" ? "Мастер‑пароль" : "Мастер‑пароль"}</label>
                <input
                  ref={vaultPw1Ref}
                  type="password"
                  value={vaultPw1}
                  onChange={(e) => setVaultPw1(e.target.value)}
                  placeholder="введите пароль"
                  onKeyDown={onVaultKeyDown}
                  autoFocus
                />
              </div>
              {vaultModal.mode === "setup" ? (
                <div className="field">
                  <label>Повторите пароль</label>
                  <input
                    type="password"
                    value={vaultPw2}
                    onChange={(e) => setVaultPw2(e.target.value)}
                    placeholder="повторите пароль"
                    onKeyDown={onVaultKeyDown}
                  />
                </div>
              ) : null}
              {vaultModal.error ? (
                <div className="muted" style={{ color: "rgba(255,77,79,0.9)", fontSize: 12 }}>
                  {vaultModal.error}
                </div>
              ) : null}
              <div className="modalActions">
                {vaultModal.mode === "unlock" ? (
                  <button
                    className="btn secondary"
                    onClick={() => {
                      setVaultModal(null);
                      setVaultPw1("");
                      setVaultPw2("");
                    }}
                  >
                    Позже
                  </button>
                ) : null}
                <button className="btn" onClick={() => void onVaultSubmit()}>
                  {vaultModal.mode === "setup" ? "Создать" : "Разблокировать"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {idleLockOpen ? (
        <div className="modalOverlay" style={{ zIndex: 10050 }}>
          <div className="modal">
            <div className="modalTitle">
              <b>Сеанс заблокирован</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Терминалы и подключения работают. Нужен мастер‑пароль хранилища.
              </span>
            </div>
            <div className="row">
              <div className="field">
                <label>Мастер‑пароль</label>
                <input
                  ref={vaultPw1Ref}
                  type="password"
                  value={vaultPw1}
                  onChange={(e) => setVaultPw1(e.target.value)}
                  placeholder="введите пароль"
                  onKeyDown={onIdleLockKeyDown}
                  autoFocus
                />
              </div>
              {idleLockError ? (
                <div className="muted" style={{ color: "rgba(255,77,79,0.9)", fontSize: 12 }}>
                  {idleLockError}
                </div>
              ) : null}
              <div className="modalActions">
                <button className="btn" onClick={() => void onIdleLockSubmit()}>
                  Разблокировать
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {changeMasterOpen ? (
        <div className="modalOverlay" style={{ zIndex: 10040 }}>
          <div className="modal">
            <div className="modalTitle">
              <b>Сменить мастер‑ключ</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Сохранённые пароли и ключи не теряются
              </span>
            </div>
            <div className="row">
              <div className="field">
                <label>Текущий мастер‑пароль</label>
                <input
                  ref={masterChangeOldRef}
                  type="password"
                  value={masterChangeOld}
                  onChange={(e) => setMasterChangeOld(e.target.value)}
                  placeholder="сейчас используемый"
                  onKeyDown={onChangeMasterKeyDown}
                  autoFocus
                />
              </div>
              <div className="field">
                <label>Новый мастер‑пароль</label>
                <input
                  type="password"
                  value={masterChangeNew1}
                  onChange={(e) => setMasterChangeNew1(e.target.value)}
                  placeholder="минимум 4 символа"
                  onKeyDown={onChangeMasterKeyDown}
                />
              </div>
              <div className="field">
                <label>Повторите новый пароль</label>
                <input
                  type="password"
                  value={masterChangeNew2}
                  onChange={(e) => setMasterChangeNew2(e.target.value)}
                  placeholder="ещё раз"
                  onKeyDown={onChangeMasterKeyDown}
                />
              </div>
              {masterChangeError ? (
                <div className="muted" style={{ color: "rgba(255,77,79,0.9)", fontSize: 12 }}>
                  {masterChangeError}
                </div>
              ) : null}
              <div className="modalActions">
                <button
                  className="btn secondary"
                  onClick={() => {
                    setChangeMasterOpen(false);
                    setMasterChangeError(undefined);
                    setMasterChangeOld("");
                    setMasterChangeNew1("");
                    setMasterChangeNew2("");
                  }}
                >
                  Отмена
                </button>
                <button className="btn" onClick={() => void onChangeMasterSubmit()}>
                  Сохранить
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {commandEditorOpen ? (
        <div className="modalOverlay" style={{ zIndex: 10035 }}>
          <div className="modal">
            <div className="modalTitle">
              <b>{commandDraft.id ? "Изменить команду" : "Новая команда"}</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Несколько строк — можно
              </span>
            </div>
            <div className="row">
              <div className="field">
                <label>Название</label>
                <input
                  value={commandDraft.title}
                  onChange={(e) => setCommandDraft((d) => ({ ...d, title: e.target.value }))}
                  placeholder="например: apt update"
                />
              </div>
              <div className="field">
                <label>Группа</label>
                <input
                  list="dmterm-command-groups-list"
                  value={commandDraft.group}
                  onChange={(e) => setCommandDraft((d) => ({ ...d, group: e.target.value }))}
                  placeholder="Группа (пусто — без группы)"
                />
                <datalist id="dmterm-command-groups-list">
                  {[
                    ...new Set(
                      savedCommands.map((c) => (c.group || "").trim()).filter(Boolean)
                    )
                  ]
                    .sort((a, b) => a.localeCompare(b, "ru"))
                    .map((g) => (
                      <option key={g} value={g} />
                    ))}
                </datalist>
              </div>
              <div className="field">
                <label>Команда</label>
                <textarea
                  value={commandDraft.body}
                  onChange={(e) => setCommandDraft((d) => ({ ...d, body: e.target.value }))}
                  placeholder="sudo apt update"
                  rows={8}
                  style={{ width: "100%", resize: "vertical", minHeight: 120 }}
                />
              </div>
              <div className="modalActions">
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => {
                    setCommandEditorOpen(false);
                    setCommandDraft({ title: "", body: "", group: "" });
                  }}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const title = commandDraft.title.trim();
                    if (!title) {
                      setToast("Укажите название");
                      window.setTimeout(() => setToast(""), 1600);
                      return;
                    }
                    const group = commandDraft.group.trim();
                    if (commandDraft.id) {
                      setSavedCommands((prev) =>
                        prev.map((x) =>
                          x.id === commandDraft.id ? { ...x, title, body: commandDraft.body, group } : x
                        )
                      );
                    } else {
                      setSavedCommands((prev) => [...prev, { id: newId(), title, body: commandDraft.body, group }]);
                    }
                    setCommandEditorOpen(false);
                    setCommandDraft({ title: "", body: "", group: "" });
                  }}
                >
                  Сохранить
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {tmuxModal ? (
        <div className="modalOverlay">
          <div className="modal">
            <div className="modalTitle">
              <b>tmux: выбрать/создать сессию</b>
              <span className="muted" style={{ fontSize: 12 }}>
                {tmuxModal.base}
              </span>
            </div>
            <div className="row">
              <div className="field">
                <label>Имя tmux-сессии</label>
                <input ref={tmuxNameRef} value={tmuxModal.suggested} onChange={(e) => setTmuxModal((m) => (m ? { ...m, suggested: e.target.value } : m))} />
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                По умолчанию: 1, потом 2, потом 3… (имя сохраняется в настройках сессии).
              </div>
              <div className="modalActions">
                <button
                  className="btn secondary"
                  onClick={() => {
                    setTmuxModal(null);
                  }}
                >
                  Отмена
                </button>
                <button
                  className="btn secondary"
                  onClick={() => {
                    setTmuxModal((m) => (m ? { ...m, suggested: nextNumberedTmuxName(m.base) } : m));
                  }}
                  title="Предложить следующее имя (…_2, …_3)"
                >
                  новая (след.)
                </button>
                <button
                  className="btn"
                  onClick={() => {
                    const sid = tmuxModal.sessionId;
                    const name = sanitizeTmuxName(tmuxModal.suggested, nextNumberedTmuxName(tmuxModal.base));
                    const next = sessions.map((s) => (s.id === sid ? { ...s, useTmux: true, tmuxSession: name } : s));
                    void persist(next);
                    setTmuxModal(null);
                    const s = next.find((x) => x.id === sid) || null;
                    void openSshTabForSession(s);
                  }}
                >
                  Подключиться
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {confirmModal ? (
        <div className="modalOverlay">
          <div className="modal">
            <div className="modalTitle">
              <b>{confirmModal.title}</b>
            </div>
            <div className="row">
              <div className="muted" style={{ fontSize: 12 }}>
                {confirmModal.body}
              </div>
              <div className="modalActions">
                <button className="btn secondary" onClick={() => setConfirmModal(null)}>
                  Отмена
                </button>
                <button
                  className="btn danger"
                  onClick={() => {
                    const fn = confirmModal.onYes;
                    setConfirmModal(null);
                    try {
                      fn();
                    } catch {}
                  }}
                >
                  Удалить
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {/* subgroup modal removed */}
      {sessionMenu ? (
        <div
          ref={sessionMenuRef}
          style={{
            position: "fixed",
            left: sessionMenu.x,
            top: sessionMenu.y,
            zIndex: 10002,
            background: "rgba(16, 22, 32, 0.98)",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 10,
            padding: 6,
            minWidth: 160,
            boxShadow: "0 20px 60px rgba(0,0,0,0.45)"
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="btn secondary"
            style={{ width: "100%", marginBottom: 6 }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const sid = sessionMenu.sessionId;
              setSessionMenu(null);
              duplicateSession(sid);
            }}
          >
            Копировать
          </button>
          <button
            className="btn secondary"
            style={{ width: "100%", marginBottom: 6 }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const sid = sessionMenu.sessionId;
              setSessionMenu(null);
              setActiveSessionId(sid);
              setShowSessionSettings(true);
              window.setTimeout(() => {
                try {
                  sessionSettingsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                } catch {}
              }, 0);
            }}
          >
            Настройки
          </button>
          <button
            className="btn secondary"
            style={{ width: "100%", marginBottom: 6 }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const sid = sessionMenu.sessionId;
              setSessionMenu(null);
              setActiveSessionId(sid);
              setShowSftp(true);
            }}
          >
            SFTP
          </button>
          <button
            className="btn danger"
            style={{ width: "100%" }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const sid = sessionMenu.sessionId;
              setSessionMenu(null);
              deleteSessionById(sid);
            }}
          >
            Удалить
          </button>
        </div>
      ) : null}
      {groupMenu ? (
        <div
          ref={groupMenuRef}
          style={{
            position: "fixed",
            left: groupMenu.x,
            top: groupMenu.y,
            zIndex: 10003,
            background: "rgba(16, 22, 32, 0.98)",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 10,
            padding: 6,
            minWidth: 200,
            boxShadow: "0 20px 60px rgba(0,0,0,0.45)"
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="muted" style={{ fontSize: 11, margin: "0 4px 8px", lineHeight: 1.35 }}>
            {groupMenu.subgroup === null ? `Группа: ${groupMenu.group}` : `${groupMenu.group} / ${groupMenu.subgroup}`}
          </div>
          <button
            className="btn secondary"
            style={{ width: "100%", marginBottom: 6 }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const gm = groupMenu;
              setGroupMenu(null);
              void openAllInGroup(gm.group, gm.subgroup);
            }}
          >
            Открыть
          </button>
          <button
            className="btn"
            style={{ width: "100%" }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const gm = groupMenu;
              setGroupMenu(null);
              startMultiMode();
              // Preselect this scope
              if (gm.subgroup === null) {
                setMultiGroupSelected(gm.group, true);
              } else {
                const targets = sessionsInGroupScope(gm.group, gm.subgroup);
                setMultiSelectedSessions((m) => {
                  const next = { ...m };
                  for (const s of targets) next[s.id] = true;
                  return next;
                });
              }
            }}
          >
            Мульти режим
          </button>
        </div>
      ) : null}
      <aside className={`sidebar ${sidebarCollapsed ? "compact" : ""}`}>
        <div className="brand">
          <h1>DMTerm</h1>
          <div className="brandAside">
            <div style={{ display: "flex", gap: 8, alignItems: "center", minWidth: 0 }}>
              <button
                className="iconBtn"
                onClick={() => setSidebarCollapsed((v) => !v)}
                title={sidebarCollapsed ? "Развернуть панель" : "Свернуть панель"}
                aria-label={sidebarCollapsed ? "Развернуть панель" : "Свернуть панель"}
              >
                <span className="icon">{sidebarCollapsed ? "▸" : "◂"}</span>
              </button>
              {!sidebarCollapsed ? (
                <span className="muted" style={{ fontSize: 12 }}>
                  SSH tabs + SFTP
                </span>
              ) : null}
            </div>
            {sidebarCollapsed ? (
              <button
                type="button"
                className={`iconBtn ${showCommandsPanel ? "open" : ""}`}
                onClick={() => setShowCommandsPanel((v) => !v)}
                title={showCommandsPanel ? "Скрыть панель команд" : "Команды — панель справа"}
                aria-label="Команды"
              >
                <span className="icon">{showCommandsPanel ? "◀" : "▶"}</span>
              </button>
            ) : null}
          </div>
        </div>

        {sidebarCollapsed ? (
          <div
            className="compactSessions"
            title="Двойной клик по иконке: открыть SSH · ПКМ: меню группы / сессии"
          >
            <button
              type="button"
              className={`miniSessionBtn compactLocalBtn ${multiMode ? "miniSessionBtnMulti" : ""}`}
              onClick={() => void openLocalTab()}
              onDoubleClick={() => void openLocalTab()}
              title="Local shell · двойной клик: ещё одна вкладка"
            >
              <span className="miniSessionIcon">Lo</span>
              {multiMode ? <span className="compactMultiPick compactMultiPickSpacer" aria-hidden="true" /> : null}
              <span className="miniSessionName">Local</span>
              {multiMode ? (
                <>
                  <span className="miniBadge">~</span>
                  <label
                    className="miniTmuxToggle"
                    title="Local tmux (dmterm_local)"
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={localTmuxUi}
                      onChange={(e) => {
                        const on = e.target.checked;
                        localStorage.setItem("dmterm:ui:localTmux", on ? "1" : "0");
                        setLocalTmuxUi(on);
                        setToast(on ? "Local tmux: вкл" : "Local tmux: выкл");
                        window.setTimeout(() => setToast(""), 900);
                      }}
                    />
                    <span>tmux</span>
                  </label>
                </>
              ) : (
                <>
                  <span className="miniBadge">~</span>
                  <label
                    className="miniTmuxToggle"
                    title="Local tmux (dmterm_local)"
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={localTmuxUi}
                      onChange={(e) => {
                        const on = e.target.checked;
                        localStorage.setItem("dmterm:ui:localTmux", on ? "1" : "0");
                        setLocalTmuxUi(on);
                        setToast(on ? "Local tmux: вкл" : "Local tmux: выкл");
                        window.setTimeout(() => setToast(""), 900);
                      }}
                    />
                    <span>tmux</span>
                  </label>
                </>
              )}
            </button>
            {compactGrouped.map((g) => (
              <div key={`miniGroup:${g.group}`} className="compactGroup">
                <button
                  className="compactGroupRow"
                  onClick={() => setCollapsedGroups((m) => ({ ...m, [g.group]: !m[g.group] }))}
                  title={(g.collapsed ? "Развернуть группу" : "Свернуть группу") + " · ПКМ: меню группы"}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setGroupMenu({ x: e.clientX, y: e.clientY, group: g.group, subgroup: null });
                  }}
                >
                  <span className="compactGroupLeft">
                    <span className="miniIcon">{g.collapsed ? "▸" : "▾"}</span>
                    {multiMode ? (
                      <label
                        className="compactGroupMultiLabel"
                        title="выбрать всю группу"
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={!!multiSelectedGroups[g.group]}
                          onChange={(e) => setMultiGroupSelected(g.group, e.target.checked)}
                        />
                        <span className="compactGroupLabel">{g.group}</span>
                      </label>
                    ) : (
                      <span className="compactGroupLabel">{g.group}</span>
                    )}
                  </span>
                  <span className="compactCount">
                    {g.subgroups.reduce((n: number, sg: any) => n + (sg.items?.length || 0), 0)}
                  </span>
                </button>
                {g.collapsed
                  ? null
                  : g.subgroups.map((sg: any) => (
                      <div key={`miniSub:${g.group}:${sg.subgroup || "__root__"}`} className="compactSubgroup">
                        {!sg.isRoot ? (
                          <button
                            className="compactSubgroupRow"
                            title={(sg.collapsed ? "Развернуть подгруппу" : "Свернуть подгруппу") + " · ПКМ: меню"}
                            onClick={() => setCollapsedSubgroups((m) => ({ ...m, [sg.key]: !m[sg.key] }))}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setGroupMenu({ x: e.clientX, y: e.clientY, group: g.group, subgroup: sg.subgroup });
                            }}
                          >
                            <span className="compactGroupLeft">
                              <span className="miniIcon">{sg.collapsed ? "▸" : "▾"}</span>
                              {multiMode ? (
                                <label
                                  className="compactGroupMultiLabel"
                                  title="выбрать всю подгруппу"
                                  onClick={(e) => e.stopPropagation()}
                                  onMouseDown={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={sg.items.every((it: any) => !!multiSelectedSessions[it.s?.id])}
                                    onChange={(e) => {
                                      const on = e.target.checked;
                                      const targets = sessionsInGroupScope(g.group, sg.subgroup);
                                      setMultiSelectedSessions((m) => {
                                        const next = { ...m };
                                        for (const s of targets) next[s.id] = on;
                                        return next;
                                      });
                                    }}
                                  />
                                  <span className="compactGroupLabel">{sg.subgroup}</span>
                                </label>
                              ) : (
                                <span className="compactGroupLabel">{sg.subgroup}</span>
                              )}
                            </span>
                            <span className="compactCount">{sg.items.length}</span>
                          </button>
                        ) : null}
                        {(sg.isRoot || !sg.collapsed ? sg.items : []).map(({ s, abbr, short }: any) => (
                          <button
                            key={`mini:${s.id}`}
                            className={`miniSessionBtn ${!sg.isRoot ? "miniSessionBtnIndented" : ""} ${
                              multiMode ? "miniSessionBtnMulti" : ""
                            } ${s.id === activeSessionId ? "active" : ""}`}
                            onClick={() => setActiveSessionId(s.id)}
                            onDoubleClick={() => void openSshTabForSession(s)}
                            onMouseDown={(e) => {
                              if (e.button === 2) {
                                e.preventDefault();
                                e.stopPropagation();
                              }
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setSessionMenu({ x: e.clientX, y: e.clientY, sessionId: s.id });
                            }}
                            title={`${s.name || s.host}\n${s.user ? s.user + "@" : ""}${s.host}:${s.port || 22}\nПКМ: меню`}
                          >
                            <span className="miniSessionIcon">{abbr}</span>
                            {multiMode ? (
                              <>
                                <label
                                  className="compactMultiPick"
                                  title="выбрать"
                                  onClick={(e) => e.stopPropagation()}
                                  onMouseDown={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={!!multiSelectedSessions[s.id]}
                                    onChange={(e) => setMultiSelectedSessions((m) => ({ ...m, [s.id]: e.target.checked }))}
                                  />
                                </label>
                                <span className="miniSessionName">{short}</span>
                                <span className="miniBadge">{s.port || 22}</span>
                                <label
                                  className="miniTmuxToggle"
                                  title="tmux: включить/выключить"
                                  onClick={(e) => e.stopPropagation()}
                                  onMouseDown={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={!!s.useTmux}
                                    onChange={(e) => setSessionTmuxEnabled(s.id, e.target.checked)}
                                  />
                                  <span>tmux</span>
                                </label>
                                <span className="miniSessionSubline">
                                  {s.user ? `${s.user}@` : ""}
                                  {s.host || "host?"}
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="miniSessionName">{short}</span>
                                <span className="miniBadge">{s.port || 22}</span>
                                <label
                                  className="miniTmuxToggle"
                                  title="tmux: включить/выключить"
                                  onClick={(e) => e.stopPropagation()}
                                  onMouseDown={(e) => e.stopPropagation()}
                                >
                                  <input type="checkbox" checked={!!s.useTmux} onChange={(e) => setSessionTmuxEnabled(s.id, e.target.checked)} />
                                  <span>tmux</span>
                                </label>
                              </>
                            )}
                          </button>
                        ))}
                      </div>
                    ))}
              </div>
            ))}
          </div>
        ) : null}

        <div className="card row">
          <div className="row cols2">
            <button className="btn" onClick={() => void openSshTab()} disabled={!activeSession?.host}>
              SSH в вкладке
            </button>
            <button className="btn" onClick={() => void openLocalTab()}>
              Local
            </button>
          </div>
          {multiMode ? (
            <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
              Мульти‑выбор активен: ПКМ — отмена · выделяй чекбоксами в списке.
            </div>
          ) : null}
          <label className="muted" style={{ fontSize: 12, display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={localTmuxUi}
              onChange={(e) => {
                const on = e.target.checked;
                localStorage.setItem("dmterm:ui:localTmux", on ? "1" : "0");
                setLocalTmuxUi(on);
                setToast(on ? "Local tmux: вкл" : "Local tmux: выкл");
                window.setTimeout(() => setToast(""), 900);
              }}
            />
            Local tmux (сессия: <b style={{ color: "rgba(230,234,242,0.92)" }}>dmterm_local</b>)
          </label>
          <div className="row cols2" style={{ marginTop: 8, alignItems: "center" }}>
            <button className="btn secondary" onClick={removeActiveSession} disabled={!activeSession}>
              Удалить
            </button>
            <label
              className="muted"
              style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap" }}
              title="После простоя (системный таймер бездействия) интерфейс скрывается за вводом мастер‑пароля; SSH/tmux сессии остаются открыты. Работает только если создано хранилище. 0 — откл."
            >
              Лок экрана
              <input
                type="number"
                min={0}
                max={999}
                step={1}
                value={screenLockMinutes}
                onChange={(e) => {
                  const v = Number.parseInt(e.target.value, 10);
                  setScreenLockMinutes(Number.isFinite(v) ? Math.max(0, Math.min(999, v)) : 0);
                }}
                style={{
                  width: 52,
                  padding: "4px 6px",
                  borderRadius: 8,
                  border: "1px solid rgba(255,255,255,0.12)",
                  background: "rgba(0,0,0,0.2)",
                  color: "inherit"
                }}
              />
              <span style={{ whiteSpace: "nowrap" }}>мин (0 — выкл.)</span>
            </label>
          </div>
          {vaultExists && vaultUnlocked && !idleLockOpen ? (
            <div style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn secondary"
                style={{ width: "100%" }}
                onClick={() => {
                  setMasterChangeError(undefined);
                  setMasterChangeOld("");
                  setMasterChangeNew1("");
                  setMasterChangeNew2("");
                  setChangeMasterOpen(true);
                }}
              >
                Сменить мастер‑ключ…
              </button>
            </div>
          ) : null}
          <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
            {!transferMode ? (
              <>
                <button className="btn secondary" onClick={startTransferMode}>
                  Выгрузить…
                </button>
                <button className="btn secondary" onClick={() => void doImport()}>
                  Загрузить…
                </button>
              </>
            ) : (
              <>
                <button className="btn secondary" onClick={cancelTransferMode}>
                  Отмена
                </button>
                <button className="btn" onClick={() => void doExportSelected()} disabled={!anyTransferSelected}>
                  Выгрузить выбранное
                </button>
              </>
            )}
          </div>
          {transferMode ? (
            <div className="muted" style={{ fontSize: 12 }}>
              Отметьте группы/хосты галочками.
            </div>
          ) : null}
          <div
            className="sidebarFooterIconRow"
            style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8, alignItems: "center" }}
          >
            <button
              className="iconBtn sidebarFooterIconBtn"
              onClick={() => setShowSftp((v) => !v)}
              title={showSftp ? "Свернуть SFTP" : "Развернуть SFTP"}
              aria-label={showSftp ? "Свернуть SFTP" : "Развернуть SFTP"}
            >
              <span className="icon">{showSftp ? "▾" : "▴"}</span>
              <span className="muted sidebarFooterIconLabel" style={{ fontSize: 12 }}>
                SFTP
              </span>
            </button>
            <button
              type="button"
              className={`iconBtn sidebarFooterIconBtn ${showCommandsPanel ? "open" : ""}`}
              onClick={() => setShowCommandsPanel((v) => !v)}
              title={showCommandsPanel ? "Скрыть панель команд" : "Команды — панель справа"}
              aria-label="Команды"
            >
              <span className="icon">{showCommandsPanel ? "◀" : "▶"}</span>
              <span className="muted sidebarFooterIconLabel" style={{ fontSize: 12 }}>
                Команды
              </span>
            </button>
            <button
              className="iconBtn sidebarFooterIconBtn"
              onClick={() => setShowSessionSettings((v) => !v)}
              title={showSessionSettings ? "Свернуть настройки" : "Развернуть настройки"}
              aria-label={showSessionSettings ? "Свернуть настройки" : "Развернуть настройки"}
            >
              <span className="icon">{showSessionSettings ? "▾" : "▴"}</span>
              <span className="muted sidebarFooterIconLabel" style={{ fontSize: 12 }}>
                Настройки
              </span>
            </button>
          </div>
        </div>

        <div className="sessions">
          {groupedSessions.map((g) => (
            <div key={`group:${g.group}`}>
              <div
                className="sessionGroupRow"
                onClick={() =>
                  setCollapsedGroups((m) => ({
                    ...m,
                    [g.group]: !m[g.group]
                  }))
                }
                title={
                  (collapsedGroups[g.group] ? "Развернуть группу" : "Свернуть группу") + " · ПКМ: меню"
                }
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setGroupMenu({ x: e.clientX, y: e.clientY, group: g.group, subgroup: null });
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setCollapsedGroups((m) => ({ ...m, [g.group]: !m[g.group] }));
                  }
                }}
              >
                <div className="sessionGroupLeft">
                  <span className="miniIcon">{collapsedGroups[g.group] ? "▸" : "▾"}</span>
                  <div className="sessionGroup">
                    <span className="sessionGroupName">
                      {transferMode || multiMode ? (
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <input
                            type="checkbox"
                            checked={transferMode ? !!transferSelectedGroups[g.group] : !!multiSelectedGroups[g.group]}
                            onChange={(e) => (transferMode ? setGroupSelected(g.group, e.target.checked) : setMultiGroupSelected(g.group, e.target.checked))}
                            onClick={(e) => e.stopPropagation()}
                          />
                          <span>{g.group}</span>
                        </label>
                      ) : (
                        g.group
                      )}
                    </span>
                  </div>
                </div>
                <span className="sessionGroupCount">{g.subgroups.reduce((n, sg) => n + (sg.items?.length || 0), 0)}</span>
              </div>

              {collapsedGroups[g.group]
                ? null
                : g.subgroups.map((sg) => (
                    <div key={`sub:${g.group}:${sg.subgroup || "__root__"}`} style={{ display: "grid", gap: 6 }}>
                      {sg.subgroup ? (
                        <div
                          className="sessionGroupRow"
                          style={{ marginLeft: 14, opacity: 0.95 }}
                          title="Подгруппа (ПКМ: меню)"
                          onClick={() => {
                            const key = `${g.group}::${sg.subgroup}`;
                            setCollapsedSubgroups((m) => ({ ...m, [key]: !m[key] }));
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setGroupMenu({ x: e.clientX, y: e.clientY, group: g.group, subgroup: sg.subgroup });
                          }}
                        >
                          <div className="sessionGroupLeft">
                            <span className="miniIcon">
                              {collapsedSubgroups[`${g.group}::${sg.subgroup}`] ? "▸" : "▾"}
                            </span>
                            <div className="sessionGroup">
                              <span className="sessionGroupName">{sg.subgroup}</span>
                            </div>
                          </div>
                          <span className="sessionGroupCount">{sg.items.length}</span>
                        </div>
                      ) : null}
                      {(collapsedSubgroups[`${g.group}::${sg.subgroup}`] ? [] : sg.items).map((s) => (
                        <div
                          key={s.id}
                          className={`sessionItem ${s.id === activeSessionId ? "active" : ""}`}
                          style={sg.subgroup ? { marginLeft: 14 } : undefined}
                          onClick={() => setActiveSessionId(s.id)}
                          onMouseDown={(e) => {
                            if (e.button === 2) {
                              e.preventDefault();
                              e.stopPropagation();
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setSessionMenu({ x: e.clientX, y: e.clientY, sessionId: s.id });
                          }}
                          onDoubleClick={() => {
                            setActiveSessionId(s.id);
                            void openSshTabForSession(s);
                          }}
                        >
                          <div className="sessionTitle">
                            <b>
                              {transferMode || multiMode ? (
                                <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                                  <input
                                    type="checkbox"
                                    checked={transferMode ? !!transferSelectedSessions[s.id] : !!multiSelectedSessions[s.id]}
                                    onChange={(e) =>
                                      transferMode
                                        ? setTransferSelectedSessions((m) => ({ ...m, [s.id]: e.target.checked }))
                                        : setMultiSelectedSessions((m) => ({ ...m, [s.id]: e.target.checked }))
                                    }
                                    onClick={(e) => e.stopPropagation()}
                                  />
                                  <span>{s.name || s.host || "без имени"}</span>
                                </label>
                              ) : (
                                s.name || s.host || "без имени"
                              )}
                            </b>
                            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                              <label
                                className="pill"
                                style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}
                                title="tmux: включить/выключить"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={!!s.useTmux}
                                  onChange={(e) => setSessionTmuxEnabled(s.id, e.target.checked)}
                                  onClick={(e) => e.stopPropagation()}
                                />
                                tmux
                              </label>
                              <span className="pill">{s.port || 22}</span>
                            </div>
                          </div>
                          <div className="muted" style={{ fontSize: 12 }}>
                            {s.user ? `${s.user}@` : ""}
                            {s.host || "host?"}
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
            </div>
          ))}
        </div>

        <div className="card row">
          <button
            className="iconBtn"
            onClick={() => setShowNewSession((v) => !v)}
            title={showNewSession ? "Свернуть «Новая сессия»" : "Развернуть «Новая сессия»"}
            aria-label={showNewSession ? "Свернуть «Новая сессия»" : "Развернуть «Новая сессия»"}
            style={{ justifyContent: "space-between", width: "100%" }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <span className="icon">{showNewSession ? "▾" : "▴"}</span>
              <span className="muted" style={{ fontSize: 12 }}>
                Новая сессия
              </span>
            </span>
          </button>
          {showNewSession ? (
            <div className="row">
              <div className="field">
                <label>Название</label>
                <input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
              </div>
              <div className="field">
                <label>Группа</label>
                <input
                  list="groups-list"
                  value={draft.group ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, group: e.target.value }))}
                  placeholder="например: Прод / Тест / Клиенты"
                />
                <datalist id="groups-list">
                  {groups.map((x) => (
                    <option key={x} value={x} />
                  ))}
                </datalist>
              </div>
              <div className="field">
                <label>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={!!draft.subgroup}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          subgroup: e.target.checked ? d.subgroup || "dev" : ""
                        }))
                      }
                    />
                    Подгруппа
                  </span>
                </label>
                {draft.subgroup ? (
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <input
                      value={draft.subgroup ?? ""}
                      onChange={(e) => setDraft((d) => ({ ...d, subgroup: e.target.value }))}
                      placeholder="например: node1"
                    />
                    <button
                      className="btn secondary"
                      onClick={() => {
                        setToast("Введите имя подгруппы в поле слева");
                        window.setTimeout(() => setToast(""), 900);
                      }}
                      title="Окно создания подгруппы"
                    >
                      создать
                    </button>
                  </div>
                ) : (
                  <div className="muted" style={{ fontSize: 12 }}>
                    Включите, чтобы задать подгруппу внутри группы.
                  </div>
                )}
              </div>
              <div className="row cols2">
                <div className="field">
                  <label>Host</label>
                  <input value={draft.host} onChange={(e) => setDraft((d) => ({ ...d, host: e.target.value }))} />
                </div>
                <div className="field">
                  <label>Port</label>
                  <input
                    value={draft.port ?? 22}
                    onChange={(e) => setDraft((d) => ({ ...d, port: Number(e.target.value) || 22 }))}
                  />
                </div>
              </div>
              <div className="row cols2">
                <div className="field">
                  <label>User</label>
                  <input value={draft.user ?? ""} onChange={(e) => setDraft((d) => ({ ...d, user: e.target.value }))} />
                </div>
                <button className="btn" onClick={addSession}>
                  Добавить
                </button>
              </div>
              <div className="field">
                <label>SSH password (target)</label>
                <input
                  type="password"
                  value={vaultUnlocked ? (draft.password ?? "") : ""}
                  onChange={(e) => setDraft((d) => ({ ...d, password: e.target.value }))}
                  placeholder={vaultUnlocked ? "" : "Разблокируйте vault чтобы сохранить пароль"}
                  disabled={!vaultUnlocked || !draft.user || !draft.host}
                />
                <div className="muted" style={{ fontSize: 12 }}>
                  {draft.user && draft.host ? `${draft.user}@${draft.host}` : "Укажите User и Host"}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </aside>

      <main className="main">
        <div className={`tabs ${dragTabId ? "dragging" : ""}`}>
          {tabs.length === 0 ? (
            <div className="muted" style={{ padding: "8px 10px" }}>
              Откройте SSH вкладку слева
            </div>
          ) : null}
          {tabs.map((t) => (
            <div
              key={t.id}
              className={`tab ${t.id === activeTabId ? "active" : ""} ${
                dragOver?.targetId === t.id && (dragOver.intent === "split" || dragOver.intent === "merge") ? "dropSplit" : ""
              } ${dragOver?.targetId === t.id && dragOver.intent === "before" ? "dropBefore" : ""} ${
                dragOver?.targetId === t.id && dragOver.intent === "after" ? "dropAfter" : ""
              }`}
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  setSelectedTabIds((m) => ({ ...m, [t.id]: !m[t.id] }));
                  return;
                }
                setSelectedTabIds({});
                setActiveTabId(t.id);
              }}
              onMouseDown={(e) => {
                // Middle click closes tab (browser-like). Prevents autoscroll.
                if (e.button === 1) {
                  e.preventDefault();
                  void closeTab(t.id);
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  void closeTab(t.id);
                }
              }}
              draggable
              onDragStart={(e) => onTabDragStart(e, t.id)}
              onDragEnd={onTabDragEnd}
              onDragOver={(e) => onTabDragOver(e, t.id)}
              onDrop={(e) => onTabDrop(e, t.id)}
            >
              <span>{t.title}</span>
              <span
                className="x"
                onClick={(e) => {
                  e.stopPropagation();
                  void closeTab(t.id);
                }}
                title="Закрыть"
              >
                ×
              </span>
            </div>
          ))}
        </div>

        <div className={`workspace ${showSftp ? "" : "oneCol"}`}>
          <div className="terminalWrap">
            {(() => {
              // Render all PTYs in stable order so xterm buffers survive merge/unmerge.
              const all = tabs.flatMap((t) => t.panes || []);
              const seen = new Set<string>();
              const uniq = all.filter((p) => {
                if (!p.ptyId) return false;
                if (seen.has(p.ptyId)) return false;
                seen.add(p.ptyId);
                return true;
              });

              const tabById = new Map<string, Tab>(tabs.map((t) => [t.id, t]));
              const visibleSlots: Record<
                string,
                {
                  left: string;
                  width: string;
                  top: string;
                  height: string;
                  writeTargets: string[];
                  active: boolean;
                  muxDividerBottom?: boolean;
                }
              > = {};

              const setSlot = (
                ptyId: string,
                leftPct: number,
                widthPct: number,
                topPct: number,
                heightPct: number,
                writeTargets: string[],
                active: boolean,
                opts?: { muxDividerBottom?: boolean }
              ) => {
                visibleSlots[ptyId] = {
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                  top: `${topPct}%`,
                  height: `${heightPct}%`,
                  writeTargets,
                  active,
                  muxDividerBottom: opts?.muxDividerBottom
                };
              };

              const active = tabs.find((t) => t.id === activeTabId) || null;
              const activePanes = active?.panes || [];
              const activeIds = activePanes.map((p) => p.ptyId).filter(Boolean);
              const layout: Tab["layout"] = active?.layout || "mux";

              if (layout === "split" && activeIds.length > 0) {
                // Split tab: vertical (left/right). No broadcast.
                const leftIds = activeIds.filter((_, i) => i % 2 === 0);
                const rightIds = activeIds.filter((_, i) => i % 2 === 1);
                const lN = Math.max(1, leftIds.length);
                const rN = Math.max(1, rightIds.length);

                leftIds.forEach((id, idx) => {
                  const top = (idx * 100) / lN;
                  const h = 100 / lN;
                  setSlot(id, 0, 50, top, h, [id], idx === 0);
                });
                rightIds.forEach((id, idx) => {
                  const top = (idx * 100) / rN;
                  const h = 100 / rN;
                  setSlot(id, 50, 50, top, h, [id], false);
                });
              } else {
                // Mux tab (default): horizontal stack. Broadcast to all panes.
                const writeTargets = activeIds;
                const n = Math.max(1, activeIds.length);
                activeIds.forEach((id, idx) => {
                  setSlot(id, 0, 100, (idx * 100) / n, 100 / n, writeTargets, idx === 0, {
                    muxDividerBottom: idx < n - 1
                  });
                });
              }

              return uniq.map((p) => {
                const slot = visibleSlots[p.ptyId];
                const visible = !!slot;
                const left = slot?.left ?? "0%";
                const width = slot?.width ?? "100%";
                const top = slot?.top ?? "0%";
                const height = slot?.height ?? "0%";
                const muxDiv = visible && layout === "mux" && slot?.muxDividerBottom;
                const cls = `terminalSlot ${visible ? "" : "hidden"}`;
                return (
                  <div key={`pty:${p.ptyId}`} className={cls} style={{ left, width, top, height }}>
                    <TerminalTab
                      ptyId={p.ptyId}
                      writeTargets={slot?.writeTargets ?? [p.ptyId]}
                      active={slot?.active ?? false}
                      visible={visible}
                      focusRequestNonce={terminalFocusNonce}
                    />
                    {muxDiv ? <div className="muxPaneDividerLine" aria-hidden /> : null}
                  </div>
                );
              });
            })()}
          </div>
          {showSftp ? <SftpPanel session={activeSession} onClose={() => setShowSftp(false)} /> : null}
          <CommandsPanel
            open={showCommandsPanel}
            commands={savedCommands}
            collapsedGroups={collapsedCommandGroups}
            onToggleGroup={(key) => setCollapsedCommandGroups((m) => ({ ...m, [key]: !m[key] }))}
            onClose={() => setShowCommandsPanel(false)}
            onRun={(body) => void insertCommandIntoActiveTerminal(body)}
            onExportCommands={() => void exportCommandsBundle()}
            onImportCommands={() => void importCommandsBundle()}
            onAdd={() => {
              setCommandDraft({ title: "", body: "", group: "" });
              setCommandEditorOpen(true);
            }}
            onEdit={(c) => {
              setCommandDraft({ id: c.id, title: c.title, body: c.body, group: (c.group || "").trim() });
              setCommandEditorOpen(true);
            }}
            onDelete={(c) => setSavedCommands((prev) => prev.filter((x) => x.id !== c.id))}
          />
        </div>

        {activeSession && showSessionSettings ? (
          <div ref={sessionSettingsRef} className="card sessionSettings">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
              <div className="muted" style={{ fontSize: 12 }}>
                Настройки активной сессии (MVP)
              </div>
              <button
                className="iconBtn"
                title="Закрыть настройки"
                aria-label="Закрыть настройки"
                onClick={() => setShowSessionSettings(false)}
              >
                <span className="icon">×</span>
              </button>
            </div>
            <div className="row cols3">
              <div className="field">
                <div className="fieldLabelRow">
                  <span>Название</span>
                </div>
                <input
                  value={activeSession.name}
                  onChange={(e) => updateActive({ name: e.target.value })}
                />
              </div>
              <div className="field">
                <div className="fieldLabelRow">
                  <span>Группа</span>
                </div>
                <input
                  list="groups-list"
                  value={activeSession.group ?? ""}
                  onChange={(e) => updateActive({ group: e.target.value })}
                />
              </div>
              <div
                className="field fieldSubgroupJump"
                style={{ gridColumn: 3, gridRow: "span 2" }}
              >
                <div className="fieldLabelRow">
                  <span>Подгруппа / Jump</span>
                  <div className="fieldCheckboxPair">
                    <label className="fieldLabelRowAction">
                      <input
                        type="checkbox"
                        checked={!!(activeSession.jumpEnabled || String(activeSession.jumpProxy || "").trim())}
                        onChange={(e) => {
                          const on = e.target.checked;
                          if (on) {
                            updateActive({ jumpEnabled: true });
                          } else {
                            updateActive({ jumpEnabled: false, jumpProxy: "", jumpPassword: "", jumpIdentityFile: undefined } as any);
                          }
                        }}
                      />
                      будет
                    </label>
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <input
                    value={activeSession.subgroup ?? ""}
                    onChange={(e) => updateActive({ subgroup: e.target.value })}
                    placeholder="подгруппа, напр. dev"
                  />
                  {activeSession.jumpEnabled || String(activeSession.jumpProxy || "").trim() ? (
                    <input
                      value={activeSession.jumpProxy ?? ""}
                      onChange={(e) => updateActive({ jumpProxy: e.target.value })}
                      placeholder="Jump: user@host"
                    />
                  ) : (
                    <input value="" disabled placeholder="Jump выкл." />
                  )}
                </div>
              </div>
              <div className="field">
                <div className="fieldLabelRow">
                  <span>Host</span>
                </div>
                <input
                  value={activeSession.host}
                  onChange={(e) => updateActive({ host: e.target.value })}
                />
              </div>
              <div className="field">
                <div className="fieldLabelRow">
                  <span>User</span>
                </div>
                <input
                  value={activeSession.user ?? ""}
                  onChange={(e) => updateActive({ user: e.target.value })}
                />
              </div>
            </div>
            <div className="row cols3" style={{ marginTop: 8 }}>
              <div className="field">
                <label>Port</label>
                <input
                  value={activeSession.port ?? 22}
                  onChange={(e) => updateActive({ port: Number(e.target.value) || 22 })}
                />
              </div>
              <div className="field">
                <label>tmux</label>
                <select
                  value={activeSession.useTmux ? "1" : "0"}
                  onChange={(e) => {
                    const on = e.target.value === "1";
                    if (on && !activeSession.tmuxSession) {
                      // Persist the generated name so reconnect always uses the same tmux session.
                      updateActive({ useTmux: true, tmuxSession: defaultTmuxNameFor(activeSession) });
                    } else {
                      updateActive({ useTmux: on });
                    }
                  }}
                >
                  <option value="0">нет</option>
                  <option value="1">да (new -A)</option>
                </select>
              </div>
              <div className="field">
                <label>tmux session</label>
                <input
                  value={activeSession.tmuxSession ?? ""}
                  onChange={(e) => updateActive({ tmuxSession: e.target.value })}
                  placeholder="astraterm (опционально)"
                />
                {activeSession.useTmux ? (
                  <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
                    <div className="muted" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      effective: <b style={{ color: "rgba(230,234,242,0.92)" }}>{effectiveTmuxName}</b>
                    </div>
                    <button
                      className="btn secondary"
                      style={{ padding: "4px 8px" }}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(effectiveTmuxName || "");
                          setToast("tmux name скопирован");
                          window.setTimeout(() => setToast(""), 900);
                        } catch {
                          setToast("не удалось скопировать");
                          window.setTimeout(() => setToast(""), 900);
                        }
                      }}
                      title="Скопировать имя tmux-сессии"
                      disabled={!effectiveTmuxName}
                    >
                      копировать
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="field">
                <label>Local forward (-L)</label>
                <input
                  value={activeSession.localForwards ?? ""}
                  onChange={(e) => updateActive({ localForwards: e.target.value })}
                  placeholder="8080:192.168.49.2:32560"
                />
              </div>
              <div className="field">
                <label>SSH password (target)</label>
                <input
                  value={vaultUnlocked ? activeSession.password ?? "" : ""}
                  onChange={(e) => updateActive({ password: e.target.value })}
                  placeholder={vaultUnlocked ? "пароль" : "разблокируйте хранилище"}
                  type="password"
                  disabled={!vaultUnlocked}
                />
                <button
                  className="btn secondary"
                  style={{ marginTop: 6 }}
                  disabled={!vaultUnlocked || !targetUserHost}
                  onClick={() => void window.api.vaultClearCredPassword({ userHost: targetUserHost })}
                  title={targetUserHost ? `Сбросить сохранённый пароль для ${targetUserHost}` : "Укажите user+host"}
                >
                  Сбросить пароль ({targetUserHost || "target"})
                </button>
              </div>
              {activeSession.jumpEnabled || String(activeSession.jumpProxy || "").trim() ? (
                <div className="field">
                  <label>Jump password</label>
                  <input
                    value={vaultUnlocked ? activeSession.jumpPassword ?? "" : ""}
                    onChange={(e) => updateActive({ jumpPassword: e.target.value })}
                    placeholder={
                      !vaultUnlocked
                        ? "разблокируйте хранилище"
                        : jumpUserHost
                          ? "пароль jump"
                          : "сначала заполните Jump (-J)"
                    }
                    type="password"
                    disabled={!vaultUnlocked || !jumpUserHost}
                  />
                  <button
                    className="btn secondary"
                    style={{ marginTop: 6 }}
                    disabled={!vaultUnlocked || !jumpUserHost}
                    onClick={() => void window.api.vaultClearCredPassword({ userHost: jumpUserHost })}
                    title={jumpUserHost ? `Сбросить сохранённый пароль для ${jumpUserHost}` : "Укажите Jump"}
                  >
                    Сбросить пароль ({jumpUserHost || "jump"})
                  </button>
                </div>
              ) : null}
              {/* (legacy) inline SFTP privateKey field removed from UI in favor of key file picker below */}
            </div>
            <div className="card" style={{ marginTop: 10, padding: 10, gridColumn: "1 / -1" }}>
              <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
                SSH аутентификация
              </div>
              {(() => {
                const showJump = !!(activeSession.jumpEnabled || String(activeSession.jumpProxy || "").trim());
                const targetMode = activeSession.identityFile ? "key" : "password";
                const jumpMode = (activeSession as any).jumpIdentityFile ? "key" : "password";
                const bothPassword = targetMode === "password" && (!showJump || jumpMode === "password");

                const modeRowClass = bothPassword && showJump ? "row cols2" : "row";
                const modeFieldStyle = bothPassword && showJump ? undefined : ({ gridColumn: "1 / -1" } as any);
                const anyKey = targetMode === "key" || (showJump && jumpMode === "key");

                if (anyKey) {
                  return (
                    <div className="sshAuthKeyGrid">
                        <div className="field">
                          <div className="fieldLabelRow tight">
                            <span>Target</span>
                          </div>
                          <select
                            value={targetMode}
                            onChange={(e) => {
                              const v = e.target.value;
                              updateActive({ identityFile: v === "password" ? undefined : activeSession.identityFile || identityCandidates[0]?.path });
                            }}
                          >
                            <option value="password">Пароль</option>
                            <option value="key">Ключ</option>
                          </select>
                        </div>

                        <div className="field">
                          <div className="fieldLabelRow tight">
                            <span>Identity file (-i)</span>
                            <button
                              type="button"
                              className="btn secondary"
                              onClick={() => void chooseIdentity("target")}
                              disabled={!activeSession.identityFile || identityCandidates.length === 0}
                            >
                              Обзор…
                            </button>
                          </div>
                          <select
                            value={activeSession.identityFile ?? ""}
                            onChange={(e) => updateActive({ identityFile: e.target.value || undefined })}
                            disabled={!activeSession.identityFile}
                          >
                            <option value="">(не выбран)</option>
                            {identityCandidates.map((f) => (
                              <option key={f.path} value={f.path}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {showJump ? (
                          <div className="field">
                            <div className="fieldLabelRow tight">
                              <span>Jump</span>
                            </div>
                            <select
                              value={jumpMode}
                              onChange={(e) => {
                                const v = e.target.value;
                                updateActive({
                                  jumpIdentityFile: v === "password" ? undefined : (activeSession as any).jumpIdentityFile || identityCandidates[0]?.path
                                } as any);
                              }}
                            >
                              <option value="password">Пароль</option>
                              <option value="key">Ключ</option>
                            </select>
                          </div>
                        ) : (
                          <div />
                        )}

                        {showJump ? (
                          <div className="field">
                            <div className="fieldLabelRow tight">
                              <span>Jump key (ProxyCommand)</span>
                              <button
                                type="button"
                                className="btn secondary"
                                onClick={() => void chooseIdentity("jump")}
                                disabled={!(activeSession as any).jumpIdentityFile || identityCandidates.length === 0}
                              >
                                Обзор…
                              </button>
                            </div>
                            <select
                              value={(activeSession as any).jumpIdentityFile ?? ""}
                              onChange={(e) => updateActive({ jumpIdentityFile: e.target.value || undefined } as any)}
                              disabled={!(activeSession as any).jumpIdentityFile}
                            >
                              <option value="">(не выбран)</option>
                              {identityCandidates.map((f) => (
                                <option key={f.path} value={f.path}>
                                  {f.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div />
                        )}
                    </div>
                  );
                }

                return (
                  <div className={modeRowClass}>
                    <div className="row" style={{ gridColumn: "1 / -1" }}>
                      <div className="field" style={modeFieldStyle}>
                        <label>Target</label>
                        <select
                          value={targetMode}
                          onChange={(e) => {
                            const v = e.target.value;
                            updateActive({ identityFile: v === "password" ? undefined : activeSession.identityFile || identityCandidates[0]?.path });
                          }}
                        >
                          <option value="password">Пароль</option>
                          <option value="key">Ключ</option>
                        </select>
                      </div>

                      {showJump ? (
                        <div className="field" style={modeFieldStyle}>
                          <label>Jump</label>
                          <select
                            value={jumpMode}
                            onChange={(e) => {
                              const v = e.target.value;
                              updateActive({ jumpIdentityFile: v === "password" ? undefined : (activeSession as any).jumpIdentityFile || identityCandidates[0]?.path } as any);
                            }}
                          >
                            <option value="password">Пароль</option>
                            <option value="key">Ключ</option>
                          </select>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}

