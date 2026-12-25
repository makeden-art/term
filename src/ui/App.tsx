import { Fragment, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SavedCommand, Session, Tab, SplitNode, TabPane, Workspace } from "./models";
import {
  buildGroupForest,
  collectIdsUnderNode,
  findNodeInForest,
  formatPathDisplay,
  mergeLegacyGroup,
  normalizeGroupPath,
  pathKeyToStoredGroup,
  reorderGroupBranch,
  sessionPathKey,
  sessionsInSubtree
} from "./groupTree";
import { SessionGroupField, type SessionGroupFieldHandle } from "./SessionGroupField";
import { CompactSessionSidebarBlock, FullSessionSidebarTree } from "./SessionSidebarTree";
import { TerminalTab } from "./TerminalTab";
import { VncTab } from "./VncTab";
import { SpiceTab } from "./SpiceTab";
import { RdpTab } from "./RdpTab";
import type { RdpConfig } from "./rdpParser";
import { SftpPanel } from "./SftpPanel";
import { CommandsPanel } from "./CommandsPanel";
import { useSessionContext } from "./SessionContext";
import { SessionSettings } from "./SessionSettings";
import {
  computeGridDimensions,
  detectLayoutMode,
  getFlatTree,
  getGridTree,
  updateSplitRatioByPath
} from "./layoutTree";
import { WorkspacesBlock } from "./WorkspacesBlock";
import { SessionLogsModal } from "./SessionLogsModal";
import { KeychainKeysModal } from "./KeychainKeysModal";
import { KeychainIdentitiesModal } from "./KeychainIdentitiesModal";
import { useI18n } from "./i18n";
import { parseSessionsFromCsv } from "./csvParser";
import {
  isEffectiveBroadcast,
  isTabInFocusMode,
  resolveCommandWriteTargets,
  resolvePaneWriteTargets
} from "./broadcastTargets";

function newId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Заголовок объединённой вкладки (mux / split): длинное тире U+2014 (явный escape — не зависит от кодировки исходника). */
const MUX_TAB_TITLE_SEP = " \u2014 ";

function dmtermRendererPerf(enabled: boolean, label: string, t0: number, detail?: string) {
  if (!enabled) return;
  const ms = (performance.now() - t0).toFixed(1);
  const d = detail ? ` ${detail}` : "";
  console.log(`[DMTerm perf][renderer] ${label}: ${ms}ms${d}`);
}

function TabTitleLabel({ tab }: { tab: Tab }) {
  const panes = tab.panes || [];
  if (panes.length < 2) return <span>{tab.title}</span>;
  const fullTitle = panes.map((p) => p.title).join(MUX_TAB_TITLE_SEP);
  if (tab.workspaceId) {
    return (
      <span className="tabTitleCompound" title={fullTitle}>
        {"🗂️ "}
        {tab.title} ({panes.length})
      </span>
    );
  }
  const visiblePanes = panes.length > 4 ? panes.slice(0, 3) : panes;
  return (
    <span className="tabTitleCompound" title={fullTitle}>
      {visiblePanes.map((p, idx) => (
        <Fragment key={p.ptyId}>
          {idx > 0 ? (
            <span className="tabTitleSep" aria-hidden="true">
              {"\u2014"}
            </span>
          ) : null}
          {p.title}
        </Fragment>
      ))}
      {panes.length > 4 ? (
        <span className="tabTitleSep" aria-hidden="true">
          {`… (+${panes.length - 3})`}
        </span>
      ) : null}
    </span>
  );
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

/** Скан ~/.ssh + пути из сессии / «Обзор», иначе <select> не показывает файл без расширения, если его не было в списке. */
function mergeIdentityFileOptions(
  candidates: { path: string; name: string }[],
  ...extraPaths: (string | undefined | null)[]
): { path: string; name: string }[] {
  const map = new Map<string, { path: string; name: string }>();
  for (const c of candidates) map.set(c.path, c);
  for (const raw of extraPaths) {
    const p = String(raw ?? "").trim();
    if (!p || map.has(p)) continue;
    const name = p.replace(/\\/g, "/").split("/").filter(Boolean).pop() || p;
    map.set(p, { path: p, name });
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

export function App() {
  const { lang, setLang, toggleLang, t } = useI18n();
  const { groups, setGroups, sessions, setSessions, activeSessionId, setActiveSessionId, activeSession, draft, setDraft } = useSessionContext();

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    const raw = localStorage.getItem("dmterm:ui:sidebarCollapsed") ?? localStorage.getItem("astraterm:ui:sidebarCollapsed");
    return raw === "1";
  });
  const [sidebarHidden, setSidebarHidden] = useState<boolean>(() => {
    return localStorage.getItem("dmterm:ui:sidebarHidden") === "1";
  });

  const [appTheme, setAppTheme] = useState<"dark" | "light">(() => {
    return (localStorage.getItem("dmterm:ui:theme") as any) || "dark";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", appTheme);
  }, [appTheme]);

  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("");
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) || null, [tabs, activeTabId]);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const [tabScrollState, setTabScrollState] = useState<{ canLeft: boolean; canRight: boolean }>({
    canLeft: false,
    canRight: false
  });
  const updateTabScrollButtons = useCallback(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const canLeft = el.scrollLeft > 2;
    const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setTabScrollState((prev) => (prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight }));
  }, []);
  const scrollTabsBy = useCallback((delta: number) => {
    const el = tabsScrollRef.current;
    if (!el) return;
    try {
      el.scrollBy({ left: delta, behavior: "smooth" });
    } catch {
      el.scrollLeft += delta;
    }
  }, []);
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => updateTabScrollButtons());
    const el = tabsScrollRef.current;
    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => updateTabScrollButtons());
      ro.observe(el);
    }
    window.addEventListener("resize", updateTabScrollButtons);
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener("resize", updateTabScrollButtons);
    };
  }, [tabs, activeTabId, sidebarHidden, sidebarCollapsed, updateTabScrollButtons]);
  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el || !activeTabId) return;
    const raf = window.requestAnimationFrame(() => {
      try {
        const activeEl = el.querySelector(".tab.active") as HTMLElement | null;
        if (activeEl) {
          const elRect = el.getBoundingClientRect();
          const tabRect = activeEl.getBoundingClientRect();
          if (tabRect.left < elRect.left) {
            el.scrollLeft = Math.max(0, el.scrollLeft - (elRect.left - tabRect.left + 8));
          } else if (tabRect.right > elRect.right) {
            el.scrollLeft += tabRect.right - elRect.right + 8;
          }
        }
      } catch {
        /* ignore */
      }
      updateTabScrollButtons();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeTabId, tabs.length, updateTabScrollButtons]);
  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
        updateTabScrollButtons();
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [updateTabScrollButtons]);
  /** Во вкладке layout split — панель для ввода и вставки команд из панели «Команды». */
  const [splitFocusedPtyId, setSplitFocusedPtyId] = useState<string | null>(null);
  /** Синхронно с кликом/focusin — иначе вставка из «Команды» может уйти в первый PTY до commit state. */
  const splitFocusedPtyIdRef = useRef<string | null>(null);
  const activateSplitPane = useCallback((ptyId: string) => {
    splitFocusedPtyIdRef.current = ptyId;
    setSplitFocusedPtyId(ptyId);
  }, []);
  const [selectedTabIds, setSelectedTabIds] = useState<Record<string, boolean>>({});
  const [dragTabId, setDragTabId] = useState<string>("");
  const [dragWantsMerge, setDragWantsMerge] = useState<boolean>(false);
  const [dragOver, setDragOver] = useState<null | { targetId: string; intent: "split" | "merge" | "before" | "after" }>(null);
  const [paneDragOver, setPaneDragOver] = useState<null | { ptyId: string; side: "top" | "bottom" | "left" | "right" }>(null);
  const [toast, setToast] = useState<string>("");
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);
  const [topMenuOpen, setTopMenuOpen] = useState<null | "file" | "edit" | "view" | "window" | "keychain" | "settings" | "help">(null);
  const [keychainKeysOpen, setKeychainKeysOpen] = useState(false);
  const [keychainIdentitiesOpen, setKeychainIdentitiesOpen] = useState(false);
  const [deleteBranchModal, setDeleteBranchModal] = useState<null | { pathKey: string; branchLeafName: string; count: number }>(null);
  const [deleteBranchInput, setDeleteBranchInput] = useState<string>("");
  const [renameBranchModal, setRenameBranchModal] = useState<null | { pathKey: string; oldName: string; parentPrefix: string }>(null);
  const [renameBranchInput, setRenameBranchInput] = useState<string>("");
  const [screenLockModalOpen, setScreenLockModalOpen] = useState(false);
  const [spicePasteModalOpen, setSpicePasteModalOpen] = useState(false);
  const [spicePasteText, setSpicePasteText] = useState("");
  const [spiceRecentFiles, setSpiceRecentFiles] = useState<Array<{ fileName: string; filePath: string; title: string; size: number; mtime: number }>>([]);
  const [screenLockDraftMin, setScreenLockDraftMin] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState("");

  const [savedIdentities, setSavedIdentities] = useState<import("./models").UserIdentity[]>(() => {
    try {
      const raw = localStorage.getItem("dmterm:identities");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map((item: any, idx: number) => {
            if (typeof item === "string") {
              return { id: `id_legacy_${idx}_${item}`, name: item, username: item };
            }
            return item;
          });
        }
      }
    } catch {}
    return [
      { id: "id_root", name: "root", username: "root" },
      { id: "id_admin", name: "admin", username: "admin" },
      { id: "id_user", name: "user", username: "user" },
      { id: "id_astra", name: "astra", username: "astra" }
    ];
  });

  const refreshIdentities = useCallback(() => {
    try {
      const raw = localStorage.getItem("dmterm:identities");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setSavedIdentities(
            parsed.map((item: any, idx: number) =>
              typeof item === "string" ? { id: `id_legacy_${idx}_${item}`, name: item, username: item } : item
            )
          );
        }
      }
    } catch {}
  }, []);

  // Global KeepAlive interval (ServerAliveInterval)
  const [globalServerAliveInterval, setGlobalServerAliveInterval] = useState<number>(() => {
    try {
      const raw = localStorage.getItem("dmterm:serverAliveInterval");
      if (raw) {
        const n = parseInt(raw, 10);
        if (!isNaN(n) && n > 0) return n;
      }
    } catch {}
    return 60;
  });
  const [serverAliveModalOpen, setServerAliveModalOpen] = useState(false);
  const [serverAliveDraftSec, setServerAliveDraftSec] = useState(60);

  // Export & Decrypt Import modals
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportMode, setExportMode] = useState<"plain" | "encrypted">("plain");
  const [exportPassword, setExportPassword] = useState("");
  const [exportPasswordConfirm, setExportPasswordConfirm] = useState("");
  const [showExportPassword, setShowExportPassword] = useState(false);
  const [exportModalError, setExportModalError] = useState<string | null>(null);

  const [decryptImportModal, setDecryptImportModal] = useState<{ envelope: any; path: string } | null>(null);
  const [decryptImportPassword, setDecryptImportPassword] = useState("");
  const [showDecryptPassword, setShowDecryptPassword] = useState(false);
  const [decryptImportError, setDecryptImportError] = useState<string | null>(null);
  const [decryptImportLoading, setDecryptImportLoading] = useState(false);

  // Group batch credentials modals
  const [assignBatchPasswordModal, setAssignBatchPasswordModal] = useState<{
    pathKey: string;
    leafName: string;
    count: number;
  } | null>(null);
  const [batchPasswordVal, setBatchPasswordVal] = useState("");
  const [showBatchPassword, setShowBatchPassword] = useState(false);

  const [assignBatchKeyModal, setAssignBatchKeyModal] = useState<{
    pathKey: string;
    leafName: string;
    count: number;
  } | null>(null);
  const [batchKeyVal, setBatchKeyVal] = useState("");

  const [assignBatchIdentityModal, setAssignBatchIdentityModal] = useState<{
    pathKey: string;
    leafName: string;
    count: number;
  } | null>(null);
  const [batchIdentityVal, setBatchIdentityVal] = useState("");

  const refreshIdentityCandidates = useCallback(async () => {
    try {
      const res = await window.api.sshListIdentityFiles();
      if (res?.ok && Array.isArray(res.files)) setIdentityCandidates(res.files);
    } catch {}
  }, []);

  useEffect(() => {
    void refreshIdentityCandidates();
  }, [refreshIdentityCandidates]);
  const [topMenuPos, setTopMenuPos] = useState<null | { x: number; y: number }>(null);
  const [identityCandidates, setIdentityCandidates] = useState<{ path: string; name: string }[]>([]);
  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null);
  const terminalWrapRef = useRef<HTMLDivElement>(null);
  const [showLogsModal, setShowLogsModal] = useState<boolean>(false);
  const [logsModalSessionId, setLogsModalSessionId] = useState<string | undefined>(undefined);

  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => {
    try {
      const raw = localStorage.getItem("dmterm:workspaces");
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("dmterm:workspaces", JSON.stringify(workspaces));
    } catch {}
    if (window.api?.configSaveWorkspaces) {
      window.api.configSaveWorkspaces(workspaces).catch(() => {});
    }
  }, [workspaces]);

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredSessions = useMemo(() => {
    if (!normalizedSearch) return sessions;
    return sessions.filter((s) => {
      const n = (s.name || "").toLowerCase();
      const h = (s.host || "").toLowerCase();
      const u = (s.user || "").toLowerCase();
      const g = (s.group || "").toLowerCase();
      const sg = (s.subgroup || "").toLowerCase();
      const p = String(s.port || "");
      const jp = (s.jumpProxy || "").toLowerCase();
      return (
        n.includes(normalizedSearch) ||
        h.includes(normalizedSearch) ||
        u.includes(normalizedSearch) ||
        g.includes(normalizedSearch) ||
        sg.includes(normalizedSearch) ||
        p.includes(normalizedSearch) ||
        jp.includes(normalizedSearch)
      );
    });
  }, [sessions, normalizedSearch]);

  const filteredWorkspaces = useMemo(() => {
    if (!normalizedSearch) return workspaces;
    return workspaces.filter((w) => {
      const nameMatch = (w.name || "").toLowerCase().includes(normalizedSearch);
      const sessionMatch = (w.sessionIds || []).some((id) =>
        filteredSessions.some((s) => s.id === id)
      );
      return nameMatch || sessionMatch;
    });
  }, [workspaces, filteredSessions, normalizedSearch]);

  const isTabFocusMode = isTabInFocusMode(activeTab, focusedPaneId);
  const isTabBroadcast = isEffectiveBroadcast(activeTab, focusedPaneId);
  const toggleBroadcast = useCallback(() => {
    if (!activeTabId) return;
    const current = isEffectiveBroadcast(activeTab, focusedPaneId);
    const nextEnabled = !current;
    if (nextEnabled && isTabFocusMode) {
      setFocusedPaneId(null);
      setToast("Broadcast включён: режим фокуса снят, видны все целевые серверы");
      window.setTimeout(() => setToast(""), 2800);
    }
    setTabs((prevTabs) =>
      prevTabs.map((t) => {
        if (t.id !== activeTabId) return t;
        return { ...t, broadcast: nextEnabled };
      })
    );
  }, [activeTabId, activeTab, focusedPaneId, isTabFocusMode]);

  const toggleFocusMode = useCallback(() => {
    if (isTabFocusMode) {
      setFocusedPaneId(null);
    } else {
      const focusTarget =
        splitFocusedPtyIdRef.current ||
        splitFocusedPtyId ||
        activeTab?.panes?.[0]?.ptyId ||
        null;
      setFocusedPaneId(focusTarget);
      if (activeTabId && isTabBroadcast) {
        setTabs((prevTabs) =>
          prevTabs.map((t) => (t.id === activeTabId ? { ...t, broadcast: false } : t))
        );
        setToast("Фокус-режим: Broadcast отключён (ввод только в этот терминал)");
        window.setTimeout(() => setToast(""), 2800);
      }
    }
  }, [isTabFocusMode, splitFocusedPtyId, activeTab, activeTabId, isTabBroadcast]);

  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      const isAlt = e.altKey;
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;
      if (isCtrlOrCmd && isAlt) {
        if (e.key === "b" || e.key === "B" || e.code === "KeyB") {
          e.preventDefault();
          e.stopPropagation();
          toggleBroadcast();
        } else if (e.key === "m" || e.key === "M" || e.code === "KeyM") {
          e.preventDefault();
          e.stopPropagation();
          toggleFocusMode();
        }
      }
    };
    window.addEventListener("keydown", handleGlobalShortcuts, true);
    return () => window.removeEventListener("keydown", handleGlobalShortcuts, true);
  }, [toggleBroadcast, toggleFocusMode]);

  const onResizeHandleMouseDown = useCallback(
    (
      e: React.MouseEvent,
      handle: {
        path: string;
        direction: "horizontal" | "vertical";
        containerLeft: number;
        containerWidth: number;
        containerTop: number;
        containerHeight: number;
      }
    ) => {
      e.preventDefault();
      e.stopPropagation();
      const wrapEl = terminalWrapRef.current;
      if (!wrapEl) return;
      const rect = wrapEl.getBoundingClientRect();
      const isH = handle.direction === "horizontal";
      const subStartPx = isH
        ? rect.left + (handle.containerLeft / 100) * rect.width
        : rect.top + (handle.containerTop / 100) * rect.height;
      const subSizePx = isH
        ? (handle.containerWidth / 100) * rect.width
        : (handle.containerHeight / 100) * rect.height;

      if (subSizePx <= 0) return;

      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = isH ? "col-resize" : "row-resize";
      document.body.style.userSelect = "none";

      const onMouseMove = (ev: MouseEvent) => {
        const clientPos = isH ? ev.clientX : ev.clientY;
        const ratio = (clientPos - subStartPx) / subSizePx;
        const clamped = Math.max(0.08, Math.min(0.92, ratio));
        setTabs((prevTabs) =>
          prevTabs.map((t) => {
            if (t.id !== activeTabId) return t;
            const currentTree = t.layoutTree || getFlatTree(t.panes);
            if (!currentTree) return t;
            return {
              ...t,
              layoutTree: updateSplitRatioByPath(currentTree, handle.path, clamped)
            };
          })
        );
      };

      const onMouseUp = () => {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
        window.dispatchEvent(new Event("resize"));
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [activeTabId]
  );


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

  const chooseIdentity = async (kind: "target" | string) => {
    const res = await window.api.sshPickIdentityFile();
    if (!res?.ok || !res.path) return;
    const p = res.path;
    const base = p.replace(/\\/g, "/").split("/").filter(Boolean).pop() || p;
    setIdentityCandidates((prev) =>
      prev.some((x) => x.path === p) ? prev : [...prev, { path: p, name: base }].sort((a, b) => a.name.localeCompare(b.name, "ru"))
    );
    if (kind.startsWith("jump_")) {
      const idx = parseInt(kind.replace("jump_", ""), 10);
      if (activeSession?.jumpProxies?.[idx]) {
        const arr = [...activeSession.jumpProxies];
        arr[idx].identityFile = p;
        updateActive({ jumpProxies: arr });
      }
    } else if (kind === "jump") {
      updateActive({ jumpIdentityFile: p } as any);
    } else {
      updateActive({ identityFile: p });
    }
  };

  const [showSftp, setShowSftp] = useState<boolean>(() => {
    const raw = localStorage.getItem("dmterm:ui:showSftp") ?? localStorage.getItem("astraterm:ui:showSftp");
    return raw === "1";
  });
  const [showSessionSettings, setShowSessionSettings] = useState<boolean>(() => {
    const raw =
      localStorage.getItem("dmterm:ui:showSessionSettings") ?? localStorage.getItem("astraterm:ui:showSessionSettings");
    return raw === "1";
  });

  useEffect(() => {
    (async () => {
      try {
        const res = await window.api.sshListIdentityFiles();
        if (res?.ok && Array.isArray(res.files)) setIdentityCandidates(res.files);
      } catch {}
    })();
  }, [showSessionSettings]);

  const [showNewSession, setShowNewSession] = useState<boolean>(() => {
    const raw = localStorage.getItem("dmterm:ui:showNewSession") ?? localStorage.getItem("astraterm:ui:showNewSession");
    return raw === "1";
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
  const [collapsedBranches, setCollapsedBranches] = useState<Record<string, boolean>>(() => {
    const raw =
      localStorage.getItem("dmterm:ui:collapsedBranches") ?? localStorage.getItem("dmterm:ui:collapsedSubgroups");
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return {};
      const out: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof k !== "string") continue;
        if (k.includes("::")) {
          const [g, s] = k.split("::");
          const nk = s ? `${g}|${String(s).replace(/\//g, "|")}` : g;
          out[nk] = !!v;
        } else {
          out[k] = !!v;
        }
      }
      return out;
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
  const [transferSelectedBranches, setTransferSelectedBranches] = useState<Record<string, boolean>>({});
  const [transferSelectedSessions, setTransferSelectedSessions] = useState<Record<string, boolean>>({});
  const [multiMode, setMultiMode] = useState<boolean>(false);
  const [multiSelectedGroups, setMultiSelectedGroups] = useState<Record<string, boolean>>({});
  const [multiSelectedBranches, setMultiSelectedBranches] = useState<Record<string, boolean>>({});
  const [multiSelectedSessions, setMultiSelectedSessions] = useState<Record<string, boolean>>({});
  const [ctrlSelectedSessions, setCtrlSelectedSessions] = useState<Record<string, boolean>>({});
  const multiSelectedSessionsRef = useRef(multiSelectedSessions);
  const ctrlSelectedSessionsRef = useRef(ctrlSelectedSessions);
  const multiSelectedGroupsRef = useRef(multiSelectedGroups);
  const multiSelectedBranchesRef = useRef(multiSelectedBranches);
  multiSelectedSessionsRef.current = multiSelectedSessions;
  ctrlSelectedSessionsRef.current = ctrlSelectedSessions;
  multiSelectedGroupsRef.current = multiSelectedGroups;
  multiSelectedBranchesRef.current = multiSelectedBranches;

  const [vaultExists, setVaultExists] = useState<boolean>(false);
  const [vaultUnlocked, setVaultUnlocked] = useState<boolean>(false);
  const [vaultModal, setVaultModal] = useState<null | { mode: "setup" | "unlock"; error?: string }>(null);
  /** Пока идёт IPC config:load — сразу показываем оверлей, не «пустое» окно до профиля сессий. */
  const [configBootPending, setConfigBootPending] = useState(true);
  const [vaultPw1, setVaultPw1] = useState<string>("");
  const [vaultPw2, setVaultPw2] = useState<string>("");
  const [isVaultLoading, setIsVaultLoading] = useState(false);
  const vaultPw1Ref = useRef<HTMLInputElement | null>(null);
  const [idleLockOpen, setIdleLockOpen] = useState<boolean>(false);
  const [idleLockError, setIdleLockError] = useState<string | undefined>(undefined);
  const idleLockOpenRef = useRef(false);
  const vaultUnlockedRef = useRef(false);
  const postIdleUnlockCooldownUntilRef = useRef(0);
  const configSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingConfigSaveRef = useRef<{ sessions: Session[]; groups: string[] } | null>(null);
  const [changeMasterOpen, setChangeMasterOpen] = useState(false);
  const [masterChangeOld, setMasterChangeOld] = useState("");
  const [masterChangeNew1, setMasterChangeNew1] = useState("");
  const [masterChangeNew2, setMasterChangeNew2] = useState("");
  const [masterChangeError, setMasterChangeError] = useState<string | undefined>(undefined);
  const masterChangeOldRef = useRef<HTMLInputElement | null>(null);
  const [tmuxModal, setTmuxModal] = useState<null | { sessionId: string; base: string; suggested: string }>(null);
  const tmuxNameRef = useRef<HTMLInputElement | null>(null);
  const [sessionMenu, setSessionMenu] = useState<null | { x: number; y: number; sessionId: string }>(null);
  const [groupMenu, setGroupMenu] = useState<null | { x: number; y: number; pathKey: string }>(null);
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
    let alive = true;
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (!alive) return;
        try {
          vaultPw1Ref.current?.focus();
          vaultPw1Ref.current?.select();
        } catch {}
      });
    });
    return () => {
      alive = false;
    };
  }, [vaultModal]);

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

  const [hostGroupsCollapsed, setHostGroupsCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("dmterm:ui:hostGroupsCollapsed") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("dmterm:ui:hostGroupsCollapsed", hostGroupsCollapsed ? "1" : "0");
    } catch {}
  }, [hostGroupsCollapsed]);

  const [hideSensitiveData, setHideSensitiveData] = useState<boolean>(() => {
    try {
      return localStorage.getItem("dmterm:ui:hideSensitiveData") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("dmterm:ui:hideSensitiveData", hideSensitiveData ? "1" : "0");
    } catch {}
  }, [hideSensitiveData]);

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

  const lockScreenNow = async () => {
    try {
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
    }
  };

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

  // NOTE: multiMode keyboard handler is declared later (after openSelectedAsMux), to avoid TDZ.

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
  const sessionGroupFieldRef = useRef<SessionGroupFieldHandle | null>(null);

  useLayoutEffect(() => {
    if (!sessionMenu || !sessionMenuRef.current) return;
    clampFixedMenuToViewport(sessionMenuRef.current, sessionMenu.x, sessionMenu.y);
  }, [sessionMenu]);

  useLayoutEffect(() => {
    if (!groupMenu || !groupMenuRef.current) return;
    clampFixedMenuToViewport(groupMenuRef.current, groupMenu.x, groupMenu.y);
  }, [groupMenu]);

  const hydrateSessionSecrets = async (
    sessionId: string,
    hint?: Pick<Session, "user" | "host" | "jumpProxy">
  ) => {
    if (!sessionId) return;
    const st = await window.api.vaultStatus();
    if (!st?.ok || !st.unlocked) return;
    const s = sessions.find((x) => x.id === sessionId);
    const base = hint
      ? {
          user: hint.user ?? s?.user,
          host: hint.host ?? s?.host,
          jumpProxy: hint.jumpProxy ?? s?.jumpProxy
        }
      : s;
    const targetUH = base?.user && base?.host ? `${base.user}@${base.host}`.trim() : "";
    const jumpUH = base?.jumpProxy ? String(base.jumpProxy).trim().split(":")[0] || "" : "";
    const res = await window.api.vaultGetSessionSecrets({
      sessionId,
      targetUserHost: targetUH || undefined,
      jumpUserHost: jumpUH || undefined
    });
    if (!res?.ok || !res.secrets) return;
    startTransition(() => {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                password: res.secrets?.password || undefined,
                jumpPassword: res.secrets?.jumpPassword || undefined,
                privateKey: res.secrets?.privateKey || undefined,
                keyPassphrase: res.secrets?.keyPassphrase || undefined
              }
            : s
        )
      );
    });
  };

  const sanitizeGroupList = (arr: string[]): string[] => [
    ...new Set(arr.map((x) => normalizeGroupPath(String(x))).filter(Boolean))
  ];

  const persist = useCallback(
    async (nextSessions: Session[] = sessions, nextGroups = groups, opts?: { debounceMs?: number }) => {
      const targetSessions = Array.isArray(nextSessions) ? nextSessions : sessions;
      const sanitized = targetSessions.map((s) => {
        const merged = mergeLegacyGroup(s);
        const { subgroup: _drop, ...rest } = s as Session & { subgroup?: string };
        return { ...rest, group: merged } as Session;
      });
      const cleanedGroups = sanitizeGroupList(Array.isArray(nextGroups) ? nextGroups : []);
      setSessions(sanitized);
      setGroups(cleanedGroups);

      const debounceMs = opts?.debounceMs ?? 0;
      if (debounceMs <= 0) {
        if (configSaveTimerRef.current) {
          clearTimeout(configSaveTimerRef.current);
          configSaveTimerRef.current = null;
        }
        pendingConfigSaveRef.current = null;
        const res = await window.api.configSave({ groups: cleanedGroups, sessions: sanitized });
        if (res?.vault) {
          setVaultExists(!!res.vault.exists);
          setVaultUnlocked(!!res.vault.unlocked);
        }
        return;
      }

      pendingConfigSaveRef.current = { sessions: sanitized, groups: cleanedGroups };
      if (configSaveTimerRef.current) clearTimeout(configSaveTimerRef.current);
      configSaveTimerRef.current = setTimeout(() => {
        configSaveTimerRef.current = null;
        const p = pendingConfigSaveRef.current;
        pendingConfigSaveRef.current = null;
        if (!p) return;
        void (async () => {
          const res = await window.api.configSave({ groups: p.groups, sessions: p.sessions });
          if (res?.vault) {
            setVaultExists(!!res.vault.exists);
            setVaultUnlocked(!!res.vault.unlocked);
          }
        })();
      }, debounceMs);
    },
    [groups]
  );

  useEffect(() => {
    return () => {
      if (configSaveTimerRef.current) {
        clearTimeout(configSaveTimerRef.current);
        configSaveTimerRef.current = null;
      }
      const p = pendingConfigSaveRef.current;
      if (p) {
        pendingConfigSaveRef.current = null;
        void window.api.configSave({ groups: p.groups, sessions: p.sessions });
      }
    };
  }, []);

  useEffect(() => {
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab || tab.layout !== "split") {
      splitFocusedPtyIdRef.current = null;
      setSplitFocusedPtyId(null);
      return;
    }
    const ids = (tab.panes || []).map((p) => p.ptyId).filter(Boolean);
    setSplitFocusedPtyId((cur) => {
      const fromRef = splitFocusedPtyIdRef.current;
      // Ref обновляется синхронно в activateSplitPane; state и этот effect часто отстают —
      // нельзя затирать ref «старым» cur, иначе команды снова уходят в левый PTY.
      let next: string | null;
      if (fromRef && ids.includes(fromRef)) next = fromRef;
      else if (cur && ids.includes(cur)) next = cur;
      else next = ids[0] ?? null;
      splitFocusedPtyIdRef.current = next;
      return next;
    });
  }, [activeTabId, tabs]);

  const insertCommandIntoActiveTerminal = async (body: string) => {
    const tab = tabs.find((t) => t.id === activeTabId);
    if (!tab?.panes?.length) {
      setToast("Откройте вкладку с терминалом");
      window.setTimeout(() => setToast(""), 2200);
      return;
    }
    const targets = resolveCommandWriteTargets(tab, splitFocusedPtyIdRef.current, focusedPaneId);
    if (!targets.length) return;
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
      const tBoot = performance.now();
      let perf = false;
      let mainPerfLogPath: string | undefined;
      let res: Awaited<ReturnType<typeof window.api.configLoad>>;
      try {
        const [flags, loaded] = await Promise.all([window.api.perfFlags(), window.api.configLoad()]);
        perf = !!flags?.perf;
        mainPerfLogPath = typeof flags?.mainPerfLogPath === "string" ? flags.mainPerfLogPath : undefined;
        res = loaded;
      } catch {
        try {
          res = await window.api.configLoad();
        } catch {
          res = { ok: false, groups: [], sessions: [], vault: { exists: false, unlocked: false } };
        }
        try {
          const f = await window.api.perfFlags();
          perf = !!f?.perf;
          mainPerfLogPath = typeof f?.mainPerfLogPath === "string" ? f.mainPerfLogPath : undefined;
        } catch {
          /* ignore */
        }
      }
      if (perf && mainPerfLogPath) {
        console.info(`[DMTerm perf] main → ${mainPerfLogPath} (tail -f или редактор); не используйте DMTERM_PERF_STDERR=1 — на Linux это может портить локальный shell.`);
      }
      dmtermRendererPerf(perf, "IPC boot (perfFlags ∥ configLoad)", tBoot, `ok=${!!res?.ok} sessions=${res?.sessions?.length ?? "?"}`);
      if (cancelled) return;
      setConfigBootPending(false);
      if (!res?.ok) return;

      const vaultExistsFlag = !!res.vault?.exists;
      const vaultUnlockedFlag = !!res.vault?.unlocked;
      /** Пока ждём мастер-пароль — не тащим в первый кадр десятки групп/дерево (блокировало ввод в модалке). */
      const needVaultModalFirst = !vaultExistsFlag || (vaultExistsFlag && !vaultUnlockedFlag);

      setVaultExists(vaultExistsFlag);
      setVaultUnlocked(vaultUnlockedFlag);
      if (!vaultExistsFlag) {
        setVaultModal({ mode: "setup" });
      } else if (!vaultUnlockedFlag) {
        setVaultModal({ mode: "unlock" });
      }

      const groupsNext = sanitizeGroupList(Array.isArray(res.groups) ? res.groups : []);

      if (Array.isArray(res.workspaces) && res.workspaces.length > 0) {
        setWorkspaces(res.workspaces);
      } else {
        try {
          const rawWs = localStorage.getItem("dmterm:workspaces");
          if (rawWs) {
            const parsedWs = JSON.parse(rawWs);
            if (Array.isArray(parsedWs) && parsedWs.length > 0) {
              setWorkspaces(parsedWs);
              void window.api?.configSaveWorkspaces?.(parsedWs);
            }
          }
        } catch {}
      }

      if (res.uiState && typeof res.uiState === "object") {
        const u = res.uiState;
        if (typeof u.showSftp === "boolean") setShowSftp(u.showSftp);
        if (typeof u.showNewSession === "boolean") setShowNewSession(u.showNewSession);
        if (typeof u.showSessionSettings === "boolean") setShowSessionSettings(u.showSessionSettings);
        if (typeof u.sidebarCollapsed === "boolean") setSidebarCollapsed(u.sidebarCollapsed);
        if (typeof u.sidebarHidden === "boolean") setSidebarHidden(u.sidebarHidden);
        if (u.collapsedGroups && typeof u.collapsedGroups === "object") setCollapsedGroups(u.collapsedGroups);
        if (u.collapsedBranches && typeof u.collapsedBranches === "object") setCollapsedBranches(u.collapsedBranches);
        if (u.collapsedCommandGroups && typeof u.collapsedCommandGroups === "object") setCollapsedCommandGroups(u.collapsedCommandGroups);
      }

      if (needVaultModalFirst) {
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        if (cancelled) return;
        await new Promise<void>((r) => window.setTimeout(r, 0));
        if (cancelled) return;
      }

      if (Array.isArray(res.sessions) && res.sessions.length > 0) {
        const tYield = performance.now();
        if (needVaultModalFirst) {
          await new Promise<void>((r) => requestAnimationFrame(() => r()));
          if (cancelled) return;
        } else {
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          });
          if (cancelled) return;
          await new Promise<void>((r) => window.setTimeout(r, 0));
          if (cancelled) return;
        }
        dmtermRendererPerf(
          perf,
          needVaultModalFirst ? "boot: vault-first → normalize sessions" : "boot: 2×rAF + setTimeout(0) → normalize",
          tYield,
          `n=${res.sessions.length}`
        );
        const rawSessions = res.sessions as Session[];
        const tMap = performance.now();
        // Normalize legacy fields.
        const normalized = rawSessions.map((s) => {
          const mergedGroup = mergeLegacyGroup(s as Session);
          const { subgroup: _dropSub, ...rest } = s as Session & { subgroup?: string };
          const base = { ...rest, group: mergedGroup } as Session;
          delete (base as any).subgroup;
          const jumpProxy = String((base as any).jumpProxy || "");
          const jumpEnabled = !!((base as any).jumpEnabled || jumpProxy.trim());
          const useTmux = !!(base as any).useTmux;
          const tmuxSession = String((base as any).tmuxSession || "").trim() || (base.id ? `dmterm_${base.id.slice(0, 8)}` : "");
          return { ...base, jumpEnabled, useTmux, tmuxSession };
        });
        dmtermRendererPerf(perf, "boot: normalize sessions (map)", tMap, `n=${normalized.length}`);
        startTransition(() => {
          setGroups(groupsNext);
          setSessions(normalized);
          setActiveSessionId(normalized[0]?.id || "");
        });
        // Persist normalization only if it changed something.
        try {
          const changed = normalized.some((s, i) => {
            const raw = rawSessions[i] as any;
            if (!raw) return true;
            return (
              String((s as any).tmuxSession || "") !== String(raw?.tmuxSession || "") ||
              !!(s as any).jumpEnabled !== !!raw?.jumpEnabled ||
              String((s as any).group || "") !== String(raw?.group || "") ||
              !!raw?.subgroup
            );
          });
          if (changed)
            void window.api.configSave({
              groups: sanitizeGroupList(Array.isArray(res.groups) ? res.groups : []),
              sessions: normalized
            });
        } catch {}
        // If vault already unlocked (e.g. in the same app run), hydrate secrets for first session.
        if (res.vault?.unlocked) {
          const first = normalized[0];
          if (first?.id)
            void hydrateSessionSecrets(first.id, {
              user: first.user,
              host: first.host,
              jumpProxy: first.jumpProxy
            });
        }
        return;
      }

      startTransition(() => {
        setGroups(groupsNext);
      });

      // Back-compat: migrate localStorage once (if present)
      const raw = localStorage.getItem("astraterm:sessions");
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return;
        const migrated = (parsed as Session[]).map((s) => {
          const mergedGroup = mergeLegacyGroup(s);
          const { subgroup: _drop, ...rest } = s as Session & { subgroup?: string };
          const base = { ...rest, group: mergedGroup } as Session;
          delete (base as any).subgroup;
          return base;
        });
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

  const ensureVaultUnlocked = useCallback(async () => {
    if (idleLockOpenRef.current) return false;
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
  }, []);

  const onVaultSubmit = async () => {
    if (!vaultModal || isVaultLoading) return;
    setIsVaultLoading(true);
    try {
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
        // Persist/hydrate in background: do not block UI right after the modal closes.
        void persist(sessions, groups);
        if (activeSessionId) void hydrateSessionSecrets(activeSessionId);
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
      if (activeSessionId) void hydrateSessionSecrets(activeSessionId);
    } finally {
      setIsVaultLoading(false);
    }
  };

  const onIdleLockSubmit = async () => {
    if (!idleLockOpen || isVaultLoading) return;
    setIsVaultLoading(true);
    try {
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
      if (activeSessionId) void hydrateSessionSecrets(activeSessionId);
    } finally {
      setIsVaultLoading(false);
    }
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
    window.api?.configSaveUiState?.({ showSftp });
  }, [showSftp]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:showSessionSettings", showSessionSettings ? "1" : "0");
    window.api?.configSaveUiState?.({ showSessionSettings });
  }, [showSessionSettings]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:showNewSession", showNewSession ? "1" : "0");
    window.api?.configSaveUiState?.({ showNewSession });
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
    window.api?.configSaveUiState?.({ collapsedGroups });
  }, [collapsedGroups]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:collapsedBranches", JSON.stringify(collapsedBranches));
    window.api?.configSaveUiState?.({ collapsedBranches });
  }, [collapsedBranches]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:collapsedCommandGroups", JSON.stringify(collapsedCommandGroups));
    window.api?.configSaveUiState?.({ collapsedCommandGroups });
  }, [collapsedCommandGroups]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:sidebarCollapsed", sidebarCollapsed ? "1" : "0");
    window.api?.configSaveUiState?.({ sidebarCollapsed });
  }, [sidebarCollapsed]);

  useEffect(() => {
    localStorage.setItem("dmterm:ui:sidebarHidden", sidebarHidden ? "1" : "0");
    window.api?.configSaveUiState?.({ sidebarHidden });
  }, [sidebarHidden]);

  const addSession = () => {
    const newSessionId = newId();
    const draftTargetUH = draft.user && draft.host ? `${draft.user}@${draft.host}`.trim() : "";
    const draftJumpUH = draft.jumpProxy ? String(draft.jumpProxy).trim().split(":")[0] || "" : "";
    const draftTargetPw = String(draft.password || "");

    const s: Session = {
      ...draft,
      id: newSessionId,
      kind: draft.kind || "ssh",
      port: draft.port || (draft.kind === "vnc" ? 5900 : draft.kind === "spice" ? 5901 : draft.kind === "rdp" ? 3389 : 22)
    };
    if (draft.kind !== "vnc" && draft.kind !== "spice" && draft.kind !== "rdp") {
      delete (s as any).password;
      delete (s as any).jumpPassword;
      delete (s as any).privateKey;
    }
    const next = [s, ...sessions];
    const gNorm = normalizeGroupPath(s.group || "");
    const nextGroups = gNorm && !groups.includes(gNorm) ? [gNorm, ...groups] : groups;
    setActiveSessionId(s.id);

    // Persist session first so allowedUserHosts/currentSessions include it before writing vault secrets.
    void (async () => {
      await persist(next, nextGroups);
      if (vaultUnlocked && draftTargetUH && draftTargetPw) {
        await window.api.vaultSetSessionSecrets({
          sessionId: newSessionId,
          targetUserHost: draftTargetUH,
          jumpUserHost: draftJumpUH || undefined,
          password: draftTargetPw
        });
      }
    })();

    // Clear secrets in draft input after adding.
    setDraft((d) => ({ ...d, password: "" }));
  };

  const updateActive = (patch: Partial<Session>) => {
    if (!activeSession) return;
    const next = sessions.map((s) => {
      if (s.id !== activeSession.id) return s;
      const u = { ...s, ...patch } as Session;
      if (patch.group !== undefined) delete (u as any).subgroup;
      return u;
    });
    const gNorm = patch.group !== undefined ? normalizeGroupPath(String(patch.group)) : "";
    const nextGroups =
      patch.group !== undefined && gNorm && !groups.includes(gNorm) ? [gNorm, ...groups] : groups;
    setSessions(next);
    if (nextGroups !== groups) setGroups(nextGroups);
    const touchesSecrets =
      patch.password !== undefined || patch.jumpPassword !== undefined || patch.privateKey !== undefined || patch.keyPassphrase !== undefined || patch.jumpProxies !== undefined;

    if (touchesSecrets) {
      const nextUser = patch.user !== undefined ? patch.user : activeSession.user;
      const nextHost = patch.host !== undefined ? patch.host : activeSession.host;
      const nextJumpProxy = patch.jumpProxy !== undefined ? patch.jumpProxy : activeSession.jumpProxy;
      const nextTargetUH = nextUser && nextHost ? `${nextUser}@${nextHost}`.trim() : "";
      const nextJumpUH = nextJumpProxy ? String(nextJumpProxy).trim().split(":")[0] || "" : "";
      const sessionId = activeSession.id;
      void (async () => {
        await persist(next, nextGroups);
        if (vaultUnlocked) {
          await window.api.vaultSetSessionSecrets({
            sessionId,
            targetUserHost: nextTargetUH || undefined,
            jumpUserHost: nextJumpUH || undefined,
            ...(patch.password !== undefined ? { password: patch.password || "" } : {}),
            ...(patch.jumpPassword !== undefined ? { jumpPassword: patch.jumpPassword || "" } : {}),
            ...(patch.privateKey !== undefined ? { privateKey: patch.privateKey || "" } : {}),
            ...(patch.keyPassphrase !== undefined ? { keyPassphrase: patch.keyPassphrase || "" } : {}),
            ...(patch.jumpProxies !== undefined
              ? {
                  jumpPasswords: patch.jumpProxies
                    .filter((j) => !j.linkedSessionId && j.host && j.password)
                    .map((j) => ({ userHost: j.user ? `${j.user}@${j.host}` : j.host, password: j.password || "" }))
                }
              : {})
          });
        }
      })();
    } else {
      void persist(next, nextGroups, { debounceMs: 450 });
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
    const base = raw || String(fallback || "").trim() || "dmterm";
    const cleaned = base.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 64);
    return cleaned || "dmterm";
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
    // Default to stable session name based on session ID so reconnects attach to the same tmux session.
    return s.id ? `dmterm_${String(s.id).slice(0, 8)}` : "dmterm";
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
      name: `${baseName} (copy)`,
      group: mergeLegacyGroup(src)
    };
    // Never duplicate secrets into session objects/config.
    delete (copy as any).subgroup;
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

  const setSessionTmuxEnabled = useCallback(
    (sessionId: string, enabled: boolean) => {
      const src = sessions.find((s) => s.id === sessionId);
      if (!src) return;
      const tmuxSession = src.tmuxSession?.trim() ? src.tmuxSession : defaultTmuxNameFor(src);
      const next = sessions.map((s) => (s.id === sessionId ? { ...s, useTmux: enabled, tmuxSession } : s));
      void persist(next);
    },
    [sessions, persist]
  );

  const openSshTabForSession = useCallback(
    async (session: Session | null) => {
      if (!session?.host) return;

      const isRdp = session.kind === "rdp" || session.port === 3389 || (session.name && /\brdp\b/i.test(session.name));
      const isVnc = session.kind === "vnc" || (session.port === 5900 && (!session.kind || session.kind === "ssh"));
      const isSpice = session.kind === "spice" || (session.port === 5901 && (!session.kind || session.kind === "ssh"));

      if (isRdp && session.kind !== "rdp") {
        session.kind = "rdp";
        setSessions((prev) => prev.map((item) => (item.id === session.id ? { ...item, kind: "rdp" } : item)));
        void persist(sessions.map((item) => (item.id === session.id ? { ...item, kind: "rdp" } : item)));
      }
      if (isVnc && session.kind !== "vnc") {
        session.kind = "vnc";
        setSessions((prev) => prev.map((item) => (item.id === session.id ? { ...item, kind: "vnc" } : item)));
        void persist(sessions.map((item) => (item.id === session.id ? { ...item, kind: "vnc" } : item)));
      }
      if (isSpice && session.kind !== "spice") {
        session.kind = "spice";
        setSessions((prev) => prev.map((item) => (item.id === session.id ? { ...item, kind: "spice" } : item)));
        void persist(sessions.map((item) => (item.id === session.id ? { ...item, kind: "spice" } : item)));
      }

      if (isVnc) {
        const ptyId = newId();
        const tab: Tab = {
          id: newId(),
          title: `[VNC] ${session.name || session.host}`,
          panes: [{ ptyId, title: session.name || session.host, sessionId: session.id, kind: "vnc", session }]
        };
        setTabs((t) => [tab, ...t]);
        setActiveTabId(tab.id);
        return;
      }
      if (isSpice) {
        const ptyId = newId();
        const tab: Tab = {
          id: newId(),
          title: `[SPICE] ${session.name || session.host}`,
          panes: [{
            ptyId,
            title: session.name || session.host,
            sessionId: session.id,
            kind: "spice",
            session,
            spiceConfig: {
              type: "spice",
              host: session.host,
              port: session.port || 5900,
              title: session.name || session.host,
              password: session.password
            }
          }]
        };
        setTabs((t) => [tab, ...t]);
        setActiveTabId(tab.id);
        return;
      }
      if (isRdp) {
        let password = session.password || "";
        if (!password && session.id && (window as any).api?.vaultGetSessionSecrets) {
          try {
            const targetUH = session.user && session.host ? `${session.user}@${session.host}`.trim() : "";
            const secRes = await (window as any).api.vaultGetSessionSecrets({
              sessionId: session.id,
              targetUserHost: targetUH || undefined
            });
            if (secRes?.ok && secRes.secrets?.password) {
              password = secRes.secrets.password;
            }
          } catch (_) {}
        }
        const clientMode = (session as any).rdpClientMode || "auto";
        const wantsNative = clientMode === "native";

        if (wantsNative) {
          try {
            const res = await (window as any).api?.rdpLaunchViewer?.({
              config: {
                host: session.host,
                port: session.port || 3389,
                user: session.user || "",
                domain: (session as any).domain || "",
                password,
                title: session.name || session.host
              }
            });
            if (res?.launched) {
              setToast(t(
                `Внешний RDP запущен (${session.name || session.host})`,
                `External RDP launched (${session.name || session.host})`
              ));
              return;
            } else if (res?.error) {
              setToast(t(
                `Ошибка нативного RDP: ${res.error}. Запуск во встроенной вкладке...`,
                `Native RDP error: ${res.error}. Opening in embedded tab...`
              ));
            }
          } catch (err) {
            console.error("Failed to launch native RDP:", err);
          }
        }
        const ptyId = newId();
        const tab: Tab = {
          id: newId(),
          title: `[RDP] ${session.name || session.host}`,
          panes: [{
            ptyId,
            title: session.name || session.host,
            sessionId: session.id,
            kind: "rdp",
            session: { ...session, password },
            rdpConfig: {
              host: session.host,
              port: session.port || 3389,
              fullAddress: `${session.host}:${session.port || 3389}`,
              username: session.user || "",
              user: session.user || "",
              domain: (session as any).domain || "",
              password,
              sharedFolder: session.sharedFolder || "",
              title: session.name || session.host
            }
          }]
        };
        setTabs((t) => [tab, ...t]);
        setActiveTabId(tab.id);
        return;
      }
      if ((session.authType ?? "password") === "password") {
        const ok = await ensureVaultUnlocked();
        if (!ok) return;
      }
      const tmuxSession = session.useTmux
        ? (String(session.tmuxSession || "").trim() || defaultTmuxNameFor(session))
        : "";
      if (session.useTmux && !String(session.tmuxSession || "").trim()) {
        const next = sessions.map((s) => (s.id === session.id ? { ...s, tmuxSession } : s));
        void persist(next);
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
          keyPassphrase: session.keyPassphrase || session.password,
          password: session.password,
          forwardX11: session.forwardX11,
          forwardX11Trusted: session.forwardX11Trusted,
          jumpProxy: session.jumpProxy,
          jumpIdentityFile: session.jumpIdentityFile,
          jumpProxies: session.jumpProxies?.map(j => {
            if (j.linkedSessionId) {
              const s = sessions.find(x => x.id === j.linkedSessionId);
              if (s) return { host: s.host, port: s.port, user: s.user, identityFile: s.identityFile };
            }
            return j;
          }),
          localForwards: session.localForwards,
          localForwardsList: session.localForwardsList,
          useTmux: !!session.useTmux,
          tmuxSession
        }
      });
      const tab: Tab = {
        id: newId(),
        title: session.name || session.host,
        panes: [{ ptyId: res.id, title: session.name || session.host, sessionId: session.id }]
      };
      setTabs((t) => [tab, ...t]);
      setActiveTabId(tab.id);
    },
    [ensureVaultUnlocked, sessions]
  );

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

  const handleSaveWorkspace = useCallback((ws: Workspace) => {
    setWorkspaces((prev) => {
      const idx = prev.findIndex((w) => w.id === ws.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = ws;
        return copy;
      }
      return [ws, ...prev];
    });
    setToast(`Рабочее пространство «${ws.name}» сохранено`);
    window.setTimeout(() => setToast(""), 1200);
  }, []);

  const handleDeleteWorkspace = useCallback((id: string) => {
    setWorkspaces((prev) => prev.filter((w) => w.id !== id));
  }, []);

  const handleReorderWorkspaces = useCallback((param: Workspace[] | string, targetId?: string) => {
    if (Array.isArray(param)) {
      setWorkspaces(param);
      return;
    }
    const draggedId = param;
    if (!targetId || draggedId === targetId) return;
    setWorkspaces((prev) => {
      const draggedIdx = prev.findIndex((w) => w.id === draggedId);
      const targetIdx = prev.findIndex((w) => w.id === targetId);
      if (draggedIdx < 0 || targetIdx < 0) return prev;
      const next = [...prev];
      const [item] = next.splice(draggedIdx, 1);
      next.splice(targetIdx, 0, item);
      return next;
    });
  }, []);

  const handleOpenWorkspace = useCallback(async (ws: Workspace) => {
    const targetSessions = ws.sessionIds
      .map((id) => sessions.find((s) => s.id === id))
      .filter(Boolean) as Session[];
    if (targetSessions.length === 0) {
      setToast("В этом рабочем пространстве нет доступных серверов");
      return;
    }

    const needsVault = targetSessions.some((s) => (s.authType ?? "password") === "password");
    if (needsVault) {
      const ok = await ensureVaultUnlocked();
      if (!ok) return;
    }

    setToast(`Подключение к рабочему пространству «${ws.name}»…`);

    const panes: Tab["panes"] = [];
    for (const s of targetSessions) {
      const tmuxSession = s.useTmux
        ? (String(s.tmuxSession || "").trim() || defaultTmuxNameFor(s))
        : "";
      try {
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
            keyPassphrase: s.keyPassphrase || s.password,
            password: s.password,
            forwardX11: s.forwardX11,
            forwardX11Trusted: s.forwardX11Trusted,
            jumpProxy: s.jumpProxy,
            jumpIdentityFile: s.jumpIdentityFile,
            jumpProxies: s.jumpProxies?.map(j => {
              if (j.linkedSessionId) {
                const ls = sessions.find(x => x.id === j.linkedSessionId);
                if (ls) return { host: ls.host, port: ls.port, user: ls.user, identityFile: ls.identityFile };
              }
              return j;
            }),
            localForwards: s.localForwards,
            localForwardsList: s.localForwardsList,
            useTmux: !!s.useTmux,
            tmuxSession
          }
        });
        panes.push({ ptyId: res.id, title: s.name || s.host, sessionId: s.id });
      } catch (e: any) {
        console.error(`Failed to start session ${s.id}:`, e);
      }
    }

    if (panes.length === 0) {
      setToast("Не удалось подключиться к серверам");
      return;
    }

    const wsLayout = ws.layout || "split";
    const initialTree =
      wsLayout === "grid"
        ? getGridTree(panes, ws.gridCols)
        : wsLayout === "vertical"
          ? getFlatTree(panes, "vertical")
          : getFlatTree(panes, "horizontal");

    const newTab: Tab = {
      id: newId(),
      title: ws.name,
      workspaceId: ws.id,
      layout: wsLayout === "mux" ? "mux" : "split",
      layoutTree: initialTree,
      panes
    };
    setTabs((t) => [newTab, ...t]);
    setActiveTabId(newTab.id);
    setToast(`Рабочее пространство «${ws.name}» открыто!`);
    window.setTimeout(() => setToast(""), 1200);
  }, [sessions, ensureVaultUnlocked]);

  const handleCloseWorkspace = useCallback(async (ws: Workspace) => {
    const matching = tabs.filter((t) => t.workspaceId === ws.id);
    if (matching.length === 0) return;
    for (const t of matching) {
      for (const p of t.panes || []) {
        // eslint-disable-next-line no-await-in-loop
        await window.api.ptyKill({ id: p.ptyId }).catch(() => {});
      }
    }
    const closingIds = new Set(matching.map((t) => t.id));
    const next = tabs.filter((t) => !closingIds.has(t.id));
    setTabs(next);
    if (closingIds.has(activeTabId)) {
      setActiveTabId(next[0]?.id || "");
    }
    setToast(`Рабочее пространство «${ws.name}» закрыто`);
    window.setTimeout(() => setToast(""), 1200);
  }, [tabs, activeTabId]);


  // Persist open tabs so we can restore them on next launch.
  useEffect(() => {
    try {
      const persistedTabs: PersistedTab[] = tabs
        .map((t) => {
          const validPanes = (t.panes || []).filter((p) => p.kind !== "sftp");
          if (validPanes.length === 0) return null;
          const sids = validPanes.map((p) => p.sessionId).filter(Boolean) as string[];
          if (sids.length > 0) return { kind: "ssh", sessionIds: sids } as const;
          return { kind: "local", count: Math.max(1, validPanes.length) } as const;
        })
        .filter(Boolean) as PersistedTab[];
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
          newTabs.push({ id: newId(), title: panes.map((p) => p.title).join(MUX_TAB_TITLE_SEP), layout: "mux", panes });
          continue;
        }
        const panes: Tab["panes"] = [];
        for (const sid of pt.sessionIds || []) {
          const s = sessions.find((x) => x.id === sid) || null;
          if (!s) continue;
          if (s.kind === "rdp") {
            let password = s.password || "";
            if (!password && s.id && (window as any).api?.vaultGetSessionSecrets) {
              try {
                const targetUH = s.user && s.host ? `${s.user}@${s.host}`.trim() : "";
                // eslint-disable-next-line no-await-in-loop
                const secRes = await (window as any).api.vaultGetSessionSecrets({
                  sessionId: s.id,
                  targetUserHost: targetUH || undefined
                });
                if (secRes?.ok && secRes.secrets?.password) {
                  password = secRes.secrets.password;
                }
              } catch (_) {}
            }
            panes.push({
              ptyId: newId(),
              title: s.name || s.host,
              sessionId: s.id,
              kind: "rdp",
              session: { ...s, password },
              rdpConfig: {
                host: s.host,
                port: s.port || 3389,
                fullAddress: `${s.host}:${s.port || 3389}`,
                username: s.user || "",
                user: s.user || "",
                domain: (s as any).domain || "",
                password,
                title: s.name || s.host
              }
            });
            continue;
          }
          if (s.kind === "vnc") {
            panes.push({ ptyId: newId(), title: s.name || s.host, sessionId: s.id, kind: "vnc", session: s });
            continue;
          }
          if (s.kind === "spice") {
            panes.push({
              ptyId: newId(),
              title: s.name || s.host,
              sessionId: s.id,
              kind: "spice",
              session: s,
              spiceConfig: {
                type: "spice",
                host: s.host,
                port: s.port || 5900,
                title: s.name || s.host,
                password: s.password
              }
            });
            continue;
          }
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
              jumpIdentityFile: s.jumpIdentityFile,
              jumpProxies: s.jumpProxies?.map(j => {
              if (j.linkedSessionId) {
                const ls = sessions.find(x => x.id === j.linkedSessionId);
                if (ls) return { host: ls.host, port: ls.port, user: ls.user, identityFile: ls.identityFile };
              }
              return j;
            }),
              localForwards: s.localForwards,
              localForwardsList: s.localForwardsList,
              useTmux: !!s.useTmux,
              tmuxSession: s.tmuxSession || ""
            }
          });
          panes.push({ ptyId: res.id, title: s.name || s.host, sessionId: s.id });
        }
        if (panes.length === 0) continue;
        const single = panes.length === 1 ? panes[0] : null;
        const tabTitle =
          single?.kind === "rdp"
            ? `[RDP] ${single.title}`
            : single?.kind === "vnc"
            ? `[VNC] ${single.title}`
            : single?.kind === "spice"
            ? `[SPICE] ${single.title}`
            : panes.map((p) => p.title).join(MUX_TAB_TITLE_SEP);
        newTabs.push({ id: newId(), title: tabTitle, layout: "mux", panes });
      }
      if (newTabs.length === 0) return;
      setTabs(newTabs);
      const idx = Math.max(0, Math.min(newTabs.length - 1, plan.activeIdx || 0));
      setActiveTabId(newTabs[idx]?.id || "");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, vaultUnlocked, tabs.length]);

  const forceCloseTab = async (tabId: string) => {
    const t = tabs.find((x) => x.id === tabId);
    if (!t) return;
    for (const p of t.panes || []) await window.api.ptyKill({ id: p.ptyId });
    const next = tabs.filter((x) => x.id !== tabId);
    setTabs(next);
    if (activeTabId === tabId) setActiveTabId(next[0]?.id || "");
  };

  const removePaneFromTree = (root: Tab["layoutTree"], target: string): Tab["layoutTree"] | "del" => {
    if (!root) return undefined;
    if (root.type === "pane") return root.ptyId === target ? "del" : root;
    const a = removePaneFromTree(root.a, target);
    const b = removePaneFromTree(root.b, target);
    if (a === "del" && b === "del") return "del";
    if (a === "del" || !a) return b === "del" ? undefined : b;
    if (b === "del" || !b) return a || undefined;
    return { ...root, a, b };
  };

  const getTabLayoutInfo = (tab: Tab): { mode: "horizontal" | "vertical" | "grid"; label: string; icon: string } => {
    const panes = tab.panes || [];
    if (panes.length < 2) return { mode: "horizontal", label: "Горизонтальное", icon: "◫" };
    const mode = detectLayoutMode(tab.layoutTree, panes.length);
    const dims = computeGridDimensions(panes.length);
    const gridLabel = `${dims.cols}×${dims.rows}`;
    if (mode === "grid") {
      return { mode: "grid", label: `Сетка ${gridLabel} (клик: переключить на горизонтальное)`, icon: "⊞" };
    }
    if (mode === "horizontal") {
      return { mode: "horizontal", label: "Горизонтальное (клик: переключить на вертикальное)", icon: "◫" };
    }
    return {
      mode: "vertical",
      label:
        panes.length >= 3
          ? `Вертикальное (клик: переключить на сетку ${gridLabel})`
          : "Вертикальное (клик: переключить на горизонтальное)",
      icon: "⊟"
    };
  };

  const getTabSplitDirection = (tree?: Tab["layoutTree"]): "horizontal" | "vertical" => {
    if (!tree || tree.type === "pane") return "horizontal";
    return tree.direction;
  };

  const cycleTabLayout = (tabId: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== tabId) return t;
        const panes = t.panes || [];
        if (panes.length < 2) return t;

        const mode = detectLayoutMode(t.layoutTree, panes.length);
        if (panes.length >= 3) {
          if (mode === "grid") {
            return { ...t, layout: "split", layoutTree: getFlatTree(panes, "horizontal") };
          }
          if (mode === "horizontal") {
            return { ...t, layout: "split", layoutTree: getFlatTree(panes, "vertical") };
          }
          return { ...t, layout: "split", layoutTree: getGridTree(panes) };
        }

        return {
          ...t,
          layout: "split",
          layoutTree: getFlatTree(panes, mode === "horizontal" ? "vertical" : "horizontal")
        };
      })
    );
  };

  const flipTabSplitDirection = cycleTabLayout;

  const reconnectTab = async (tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const panes = tab.panes || [];
    if (panes.length === 0) return;

    setToast(t("Переподключение сессий…", "Reconnecting sessions…"));
    const idMap = new Map<string, string>();
    const updatedPanes: Tab["panes"] = [];

    for (const p of panes) {
      const oldPtyId = p.ptyId;
      let newPtyId = "";
      if (p.sessionId && p.sessionId !== "local") {
        const session = sessions.find((s) => s.id === p.sessionId);
        if (session) {
          const tmuxSession = session.useTmux
            ? (String(session.tmuxSession || "").trim() || defaultTmuxNameFor(session))
            : "";
          try {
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
                keyPassphrase: session.keyPassphrase || session.password,
                forwardX11: session.forwardX11,
                forwardX11Trusted: session.forwardX11Trusted,
                jumpProxy: session.jumpProxy,
                jumpIdentityFile: session.jumpIdentityFile,
                jumpProxies: session.jumpProxies?.map((j) => {
                  if (j.linkedSessionId) {
                    const s = sessions.find((x) => x.id === j.linkedSessionId);
                    if (s) return { host: s.host, port: s.port, user: s.user, identityFile: s.identityFile };
                  }
                  return j;
                }),
                localForwards: session.localForwards,
                localForwardsList: session.localForwardsList,
                useTmux: !!session.useTmux,
                tmuxSession
              }
            });
            newPtyId = res.id;
          } catch (e: any) {
            console.error("Failed to reconnect pane", p, e);
          }
        }
      } else {
        try {
          const res = await window.api.ptyStart({ cols: 120, rows: 30 });
          newPtyId = res.id;
        } catch (e: any) {
          console.error("Failed to reconnect local pane", p, e);
        }
      }

      if (newPtyId) {
        idMap.set(oldPtyId, newPtyId);
        updatedPanes.push({ ...p, ptyId: newPtyId });
        try {
          void window.api.ptyKill({ id: oldPtyId });
        } catch {}
      } else {
        updatedPanes.push(p);
      }
    }

    const replaceTreeIds = (node: Tab["layoutTree"]): Tab["layoutTree"] => {
      if (!node) return undefined;
      if (node.type === "pane") {
        return { ...node, ptyId: idMap.get(node.ptyId) || node.ptyId };
      }
      return {
        ...node,
        a: replaceTreeIds(node.a),
        b: replaceTreeIds(node.b)
      };
    };

    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== tabId) return t;
        const newTree = t.layoutTree ? replaceTreeIds(t.layoutTree) : undefined;
        return {
          ...t,
          panes: updatedPanes,
          layoutTree: newTree
        };
      })
    );

    setToast(t("Сессии переподключены", "Sessions reconnected"));
    window.setTimeout(() => setToast(""), 1200);
  };

  const closePane = async (tabId: string, ptyId: string) => {
    void window.api.ptyKill({ id: ptyId });
    setTabs((prev) => {
      const tab = prev.find((t) => t.id === tabId);
      if (!tab) return prev;
      const remainingPanes = (tab.panes || []).filter((p) => p.ptyId !== ptyId);
      if (remainingPanes.length === 0) {
        const next = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) setActiveTabId(next[0]?.id || "");
        return next;
      }
      const newTree = removePaneFromTree(tab.layoutTree, ptyId);
      const newTitle = remainingPanes.length === 1 ? remainingPanes[0].title : remainingPanes.map((p) => p.title).join(", ");
      const nextTab = { ...tab, title: newTitle, panes: remainingPanes, layoutTree: newTree === "del" ? undefined : newTree };
      return prev.map((t) => t.id === tabId ? nextTab : t);
    });
  };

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

  function replacePaneInTree(node: Tab["layoutTree"], oldPtyId: string, newPtyId: string): Tab["layoutTree"] {
    if (!node) return node;
    if (node.type === "pane") return node.ptyId === oldPtyId ? { ...node, ptyId: newPtyId } : node;
    return {
      ...node,
      a: replacePaneInTree(node.a, oldPtyId, newPtyId)!,
      b: replacePaneInTree(node.b, oldPtyId, newPtyId)!
    };
  }

  const reconnectingPtyRef = useRef<Set<string>>(new Set());
  async function reconnectSshPane(tabId: string, oldPtyId: string) {
    if (reconnectingPtyRef.current.has(oldPtyId)) return;
    const targetTab = tabs.find((t) => t.id === tabId);
    const targetPane = targetTab?.panes?.find((p) => p.ptyId === oldPtyId);
    const s = (targetPane?.sessionId ? sessions.find((x) => x.id === targetPane.sessionId) : undefined) || targetPane?.session;
    if (!s || (s.kind && s.kind !== "ssh")) {
      setToast("Не найдены параметры SSH-сессии для переподключения");
      return;
    }
    reconnectingPtyRef.current.add(oldPtyId);
    try {
      const tmuxSession = s.useTmux
        ? (String(s.tmuxSession || "").trim() || defaultTmuxNameFor(s))
        : "";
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
          keyPassphrase: s.keyPassphrase || s.password,
          password: s.password,
          forwardX11: s.forwardX11,
          forwardX11Trusted: s.forwardX11Trusted,
          jumpProxy: s.jumpProxy,
          jumpIdentityFile: s.jumpIdentityFile,
          jumpProxies: s.jumpProxies?.map((j) => {
            if (j.linkedSessionId) {
              const ls = sessions.find((x) => x.id === j.linkedSessionId);
              if (ls) return { host: ls.host, port: ls.port, user: ls.user, identityFile: ls.identityFile };
            }
            return j;
          }),
          localForwards: s.localForwards,
          localForwardsList: s.localForwardsList,
          useTmux: !!s.useTmux,
          tmuxSession
        }
      });
      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== tabId) return t;
          return {
            ...t,
            panes: (t.panes || []).map((p) =>
              p.ptyId === oldPtyId ? { ...p, ptyId: res.id, exited: false } : p
            ),
            layoutTree: replacePaneInTree(t.layoutTree, oldPtyId, res.id)
          };
        })
      );
      setFocusedPaneId((cur) => (cur === oldPtyId ? res.id : cur));
    } catch (e: any) {
      setToast(`Не удалось переподключиться: ${e?.message || String(e)}`);
    } finally {
      reconnectingPtyRef.current.delete(oldPtyId);
    }
  }

  useEffect(() => {
    const unsub = window.api.onPtyExit?.(({ id, connectionLost }) => {
      setTabs((prev) => {
        const tab = prev.find((t) => (t.panes || []).some((p) => p.ptyId === id));
        if (!tab) return prev;
        const exitedPane = (tab.panes || []).find((p) => p.ptyId === id);
        if (connectionLost && exitedPane?.sessionId && (!exitedPane.kind || exitedPane.kind === "terminal")) {
          return prev.map((t) =>
            t.id !== tab.id
              ? t
              : {
                  ...t,
                  panes: (t.panes || []).map((p) => (p.ptyId === id ? { ...p, exited: true } : p))
                }
          );
        }
        const remainingPanes = (tab.panes || []).filter((p) => p.ptyId !== id);
        if (remainingPanes.length === 0) {
          const next = prev.filter((t) => t.id !== tab.id);
          setActiveTabId((cur) => (cur === tab.id ? next[0]?.id || "" : cur));
          return next;
        }
        const newTree = removePaneFromTree(tab.layoutTree, id);
        const newTitle = remainingPanes.length === 1 ? remainingPanes[0].title : remainingPanes.map((p) => p.title).join(", ");
        const nextTab = { ...tab, title: newTitle, panes: remainingPanes, layoutTree: newTree === "del" ? undefined : newTree };
        return prev.map((t) => (t.id === tab.id ? nextTab : t));
      });
    });
    return () => unsub?.();
  }, []);

  const splitActiveTabWithSession = async (
    rawSessionId: string,
    side: "horizontal" | "vertical",
    targetPtyId?: string,
    explicitTargetTabId?: string,
    insertBefore: boolean = false
  ) => {
    let sessionId = String(rawSessionId || "").trim();
    try {
      const p = JSON.parse(sessionId);
      if (Array.isArray(p) && p.length > 0) sessionId = String(p[0]);
      else if (typeof p === "string") sessionId = p;
    } catch {}

    const targetTab = (explicitTargetTabId ? tabs.find((t) => t.id === explicitTargetTabId) : null) ||
      (targetPtyId ? tabs.find((t) => t.panes?.some((p) => p.ptyId === targetPtyId)) : null) ||
      tabs.find((t) => t.id === activeTabId) ||
      tabs[0];
    if (!targetTab) {
      if (sessionId === "local") {
        await openLocalTab();
      } else {
        const s = sessions.find((x) => x.id === sessionId);
        if (s) {
          setActiveSessionId(s.id);
          await openSshTabForSession(s);
        }
      }
      return;
    }

    // Check if sessionId is an existing tab from top tabs bar
    const sourceTab = tabs.find((t) => t.id === sessionId);
    if (sourceTab && sourceTab.id !== targetTab.id) {
      const panesToAdd = sourceTab.panes || [];
      const subTree = sourceTab.layoutTree || getFlatTree(sourceTab.panes);
      setTabs((prev) => {
        const cur = prev.find((t) => t.id === targetTab.id);
        if (!cur) return prev;
        const remainingTabs = prev.filter((t) => t.id !== sourceTab.id);
        const updatedPanes = insertBefore ? [...panesToAdd, ...(cur.panes || [])] : [...(cur.panes || []), ...panesToAdd];
        const newTitle = updatedPanes.map((p) => p.title).join(MUX_TAB_TITLE_SEP);
        const baseTree = cur.layoutTree || getFlatTree(cur.panes);

        let inserted = false;
        const insertTree = (root: Tab["layoutTree"]): Tab["layoutTree"] => {
          if (!root) {
            inserted = true;
            return subTree;
          }
          if (root.type === "pane") {
            if (root.ptyId === targetPtyId || !targetPtyId) {
              inserted = true;
              return {
                type: "split",
                direction: side,
                ratio: 0.5,
                a: root,
                b: subTree
              };
            }
            return root;
          }
          const nextA = insertTree(root.a);
          if (inserted) {
            return { ...root, a: nextA!, b: root.b };
          }
          const nextB = insertTree(root.b);
          return { ...root, a: root.a, b: nextB! };
        };

        let newTree = baseTree ? insertTree(baseTree) : subTree;
        if (!inserted && baseTree && subTree) {
          newTree = {
            type: "split",
            direction: side,
            ratio: 0.5,
            a: baseTree,
            b: subTree
          };
        }
        return remainingTabs.map((t) =>
          t.id === targetTab.id ? { ...t, layout: t.layout || "split", title: newTitle, panes: updatedPanes, layoutTree: newTree } : t
        );
      });
      setActiveTabId(targetTab.id);
      return;
    }

    let res: { id: string };
    let paneTitle = "Terminal";
    if (sessionId === "local") {
      res = await window.api.ptyStart({ cols: 120, rows: 30 });
      paneTitle = "Local";
    } else {
      const s = sessions.find((x) => x.id === sessionId);
      if (!s) return;
      if (s.kind === "vnc") {
        res = { id: newId() };
        paneTitle = s.name || s.host;
      } else {
        if ((s.authType ?? "password") === "password") {
          const ok = await ensureVaultUnlocked();
          if (!ok) return;
        }
        res = await window.api.ptyStart({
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
            keyPassphrase: s.keyPassphrase || s.password,
            password: s.password,
            forwardX11: s.forwardX11,
            forwardX11Trusted: s.forwardX11Trusted,
            jumpProxy: s.jumpProxy,
            jumpIdentityFile: s.jumpIdentityFile,
            jumpProxies: s.jumpProxies?.map((j) => {
              if (j.linkedSessionId) {
                const ls = sessions.find((x) => x.id === j.linkedSessionId);
                if (ls) return { host: ls.host, port: ls.port, user: ls.user, identityFile: ls.identityFile };
              }
              return j;
            }),
            localForwards: s.localForwards,
            localForwardsList: s.localForwardsList,
            useTmux: !!s.useTmux,
            tmuxSession: s.useTmux ? (String(s.tmuxSession || "").trim() || defaultTmuxNameFor(s)) : ""
          }
        });
        paneTitle = s.name || s.host;
      }
    }

    const sObj = sessionId === "local" ? undefined : sessions.find((x) => x.id === sessionId);
    const newPane: TabPane = {
      ptyId: res.id,
      title: paneTitle,
      sessionId: sessionId === "local" ? undefined : sessionId,
      kind: sObj?.kind === "vnc" ? "vnc" : "terminal",
      session: sObj
    };
    const insertPtyId = targetPtyId || targetTab.panes?.[targetTab.panes.length - 1]?.ptyId || res.id;

    setTabs((prev) => {
      const cur = prev.find((t) => t.id === targetTab.id);
      if (!cur) return prev;
      const updatedPanes = insertBefore ? [newPane, ...(cur.panes || [])] : [...(cur.panes || []), newPane];
      const newPaneNode: Tab["layoutTree"] = { type: "pane", ptyId: res.id };

      let inserted = false;
      const insertInTree = (root: Tab["layoutTree"]): Tab["layoutTree"] => {
        if (!root) {
          inserted = true;
          return newPaneNode;
        }
        if (root.type === "pane") {
          if (root.ptyId === insertPtyId || !targetPtyId) {
            inserted = true;
            return {
              type: "split",
              direction: side,
              ratio: 0.5,
              a: insertBefore ? newPaneNode : root,
              b: insertBefore ? root : newPaneNode
            };
          }
          return root;
        }
        const nextA = insertInTree(root.a);
        if (inserted) {
          return { ...root, a: nextA!, b: root.b };
        }
        const nextB = insertInTree(root.b);
        return { ...root, a: root.a, b: nextB! };
      };

      const baseTree = cur.layoutTree || getFlatTree(cur.panes);
      let newTree = baseTree ? insertInTree(baseTree) : newPaneNode;
      if (!inserted && baseTree) {
        newTree = {
          type: "split",
          direction: side,
          ratio: 0.5,
          a: baseTree,
          b: newPaneNode
        };
      }
      const newTitle = updatedPanes.map((p) => p.title).join(MUX_TAB_TITLE_SEP);
      return prev.map((t) => (t.id === targetTab.id ? { ...t, layout: t.layout || "split", title: newTitle, panes: updatedPanes, layoutTree: newTree } : t));
    });
    setActiveTabId(targetTab.id);
  };

  const restoreClosedTab = async () => {
    const pt = closedTabsRef.current.shift();
    if (!pt) return;
    if (pt.kind === "local") {
      await openLocalTab();
      return;
    }
    const isMultiple = pt.sessionIds && pt.sessionIds.length > 1;
    if (isMultiple) {
      // Actually there's no easy restore for mux right now, just restore the first one or we can just restore first
      const s = sessions.find((x) => x.id === pt.sessionIds[0]) || null;
      if (!s) return;
      setActiveSessionId(s.id);
      await openSshTabForSession(s);
    } else {
      const s = sessions.find((x) => x.id === pt.sessionIds[0]) || null;
      if (!s) return;
      setActiveSessionId(s.id);
      await openSshTabForSession(s);
    }
  };

  const openSftpTab = (targetSession?: Session | null) => {
    const s = targetSession || activeSession || sessions[0];
    const sTitle = s ? `[SFTP] ${s.name || s.host}` : "[SFTP]";
    const ptyId = `sftp-${s?.id || "default"}-${Date.now()}`;
    const newPane: TabPane = {
      ptyId,
      title: sTitle,
      sessionId: s?.id,
      session: s || undefined,
      kind: "sftp"
    };
    const newTab: Tab = {
      id: `tab-sftp-${Date.now()}`,
      title: sTitle,
      panes: [newPane]
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };



  const moveTab = (fromId: string, targetId: string, place: "before" | "after") => {
    setTabs((prev) => {
      const fromIdx = prev.findIndex((t) => t.id === fromId);
      const targetIdx = prev.findIndex((t) => t.id === targetId);
      if (fromIdx < 0 || targetIdx < 0 || fromIdx === targetIdx) return prev;
      const next = prev.slice();
      const [item] = next.splice(fromIdx, 1);
      const newTargetIdx = next.findIndex((t) => t.id === targetId);
      if (newTargetIdx < 0) return prev;
      const insertIdx = place === "before" ? newTargetIdx : newTargetIdx + 1;
      next.splice(insertIdx, 0, item);
      return next;
    });
  };

  const onTabDragStart = (e: React.DragEvent, tabId: string) => {
    setDragTabId(tabId);
    setDragWantsMerge(!!(e.ctrlKey || e.metaKey));
    setDragOver(null);
    try {
      e.dataTransfer.effectAllowed = "all";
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
    if (e.ctrlKey || e.metaKey || dragWantsMerge) {
      return dragWantsMerge ? ("merge" as const) : ("split" as const);
    }
    if (ratio < 0.5) return "before" as const;
    return "after" as const;
  };

  const onTabDragOver = (e: React.DragEvent, tabId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragTabId && dragTabId === tabId) return;
    const intent = tabIntentFromEvent(e);
    setDragOver({ targetId: tabId, intent });
  };

  const onPaneDragOver = (e: React.DragEvent, ptyId: string) => {
    e.preventDefault();
    if (!dragTabId && !e.dataTransfer.types.includes("text/plain")) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width;
    const ny = (e.clientY - r.top) / r.height;
    let side: "top" | "bottom" | "left" | "right" = "right";
    if (ny < 0.25) side = "top";
    else if (ny > 0.75) side = "bottom";
    else if (nx < 0.25) side = "left";
    else if (nx > 0.75) side = "right";
    else {
      // center hovering: we can merge into mux if we wanted, but let's assume splitting.
      // we can default to right split if it's in the center right.
      side = nx > 0.5 ? "right" : "left";
    }
    setPaneDragOver({ ptyId, side });
  };

  const onPaneDrop = async (e: React.DragEvent, targetPtyId: string) => {
    e.preventDefault();
    let fromId = dragTabId || e.dataTransfer.getData("text/plain");
    const side = paneDragOver?.side || "right";
    setPaneDragOver(null);
    if (!fromId) return;

    try {
      const p = JSON.parse(fromId);
      if (Array.isArray(p) && p.length > 0) fromId = String(p[0]);
      else if (typeof p === "string") fromId = p;
    } catch {}

    const splitDirection = (side === "left" || side === "right") ? "horizontal" : "vertical";
    await splitActiveTabWithSession(fromId, splitDirection, targetPtyId);
  };

  const onTabDrop = async (e: React.DragEvent, tabId: string) => {
    e.preventDefault();
    const rawFromId = dragTabId || e.dataTransfer.getData("text/plain");
    if (!rawFromId) return;

    let fromId = rawFromId.trim();
    try {
      const p = JSON.parse(fromId);
      if (Array.isArray(p) && p.length > 0) fromId = String(p[0]);
      else if (typeof p === "string") fromId = p;
    } catch {}

    if (fromId === tabId) return;
    const intent = dragOver?.targetId === tabId ? dragOver.intent : tabIntentFromEvent(e);

    const fromTab = tabs.find((t) => t.id === fromId);
    if (fromTab) {
      if (intent === "merge" || intent === "split") {
        setTabs((prev) => {
          const from = prev.find((t) => t.id === fromId);
          const to = prev.find((t) => t.id === tabId);
          if (!from || !to) return prev;

          const selected = Object.keys(selectedTabIds).filter((k) => selectedTabIds[k]);
          const mergeIds = new Set<string>([fromId, tabId, ...(intent === "merge" ? selected : [])]);
          const tabsToCombine = prev.filter((t) => mergeIds.has(t.id));
          const keep = prev.filter((t) => !mergeIds.has(t.id));
          const panes = tabsToCombine.flatMap((t) => t.panes || []);
          const title = panes.map((p) => p.title).join(MUX_TAB_TITLE_SEP);

          const treeTo = to.layoutTree || getFlatTree(to.panes);
          const treeFrom = from.layoutTree || getFlatTree(from.panes);
          const newTree: Tab["layoutTree"] = (treeTo && treeFrom)
            ? { type: "split", direction: "horizontal", ratio: 0.5, a: treeTo, b: treeFrom }
            : (treeTo || treeFrom);

          const combinedTab: Tab = {
            id: newId(),
            title,
            layout: intent === "merge" ? "mux" : "split",
            broadcast: intent === "merge",
            panes,
            layoutTree: newTree
          };
          setActiveTabId(combinedTab.id);
          setSelectedTabIds({});
          return [combinedTab, ...keep];
        });
      } else {
        moveTab(fromId, tabId, intent === "before" ? "before" : "after");
      }
    } else {
      const s = sessions.find((x) => x.id === fromId);
      if (s || fromId === "local") {
        await splitActiveTabWithSession(fromId, "horizontal", undefined, tabId);
      }
    }

    setDragTabId("");
    setDragWantsMerge(false);
    setDragOver(null);
  };

  const groupForest = useMemo(() => buildGroupForest(filteredSessions, groups), [filteredSessions, groups]);

  const setGroupSelected = useCallback(
    (topPathKey: string, on: boolean) => {
      setTransferSelectedGroups((m) => ({ ...m, [topPathKey]: on }));
      const node = findNodeInForest(groupForest, topPathKey);
      if (!node) return;
      const ids = collectIdsUnderNode(node);
      if (ids.length === 0) return;
      setTransferSelectedSessions((m) => {
        const next = { ...m };
        for (const id of ids) next[id] = on;
        return next;
      });
    },
    [groupForest]
  );

  const setMultiGroupSelected = useCallback(
    (topPathKey: string, on: boolean) => {
      setMultiSelectedGroups((m) => ({ ...m, [topPathKey]: on }));
      const node = findNodeInForest(groupForest, topPathKey);
      if (!node) return;
      const ids = collectIdsUnderNode(node);
      if (ids.length === 0) return;
      setMultiSelectedSessions((m) => {
        const next = { ...m };
        for (const id of ids) next[id] = on;
        return next;
      });
    },
    [groupForest]
  );

  const setTransferBranchSelected = useCallback(
    (pathKey: string, on: boolean) => {
      setTransferSelectedBranches((m) => ({ ...m, [pathKey]: on }));
      const node = findNodeInForest(groupForest, pathKey);
      if (!node) return;
      const ids = collectIdsUnderNode(node);
      setTransferSelectedSessions((m) => {
        const next = { ...m };
        for (const id of ids) next[id] = on;
        return next;
      });
    },
    [groupForest]
  );

  const setMultiBranchSelected = useCallback(
    (pathKey: string, on: boolean) => {
      setMultiSelectedBranches((m) => ({ ...m, [pathKey]: on }));
      const node = findNodeInForest(groupForest, pathKey);
      if (!node) return;
      const ids = collectIdsUnderNode(node);
      setMultiSelectedSessions((m) => {
        const next = { ...m };
        for (const id of ids) next[id] = on;
        return next;
      });
    },
    [groupForest]
  );

  /** Отдельная вкладка на каждую сессию в ветке (префикс pathKey). */
  const openAllAtPath = async (pathKey: string) => {
    const targets = sessionsInSubtree(sessions, pathKey);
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

  const anyTransferSelected = useMemo(() => {
    return (
      Object.values(transferSelectedGroups).some(Boolean) ||
      Object.values(transferSelectedBranches).some(Boolean) ||
      Object.values(transferSelectedSessions).some(Boolean)
    );
  }, [transferSelectedGroups, transferSelectedBranches, transferSelectedSessions]);

  const anyMultiSelected = useMemo(() => {
    return (
      Object.values(multiSelectedGroups).some(Boolean) ||
      Object.values(multiSelectedBranches).some(Boolean) ||
      Object.values(multiSelectedSessions).some(Boolean)
    );
  }, [multiSelectedGroups, multiSelectedBranches, multiSelectedSessions]);

  const startTransferMode = () => {
    setTransferMode(true);
    setTransferSelectedGroups({});
    setTransferSelectedBranches({});
    setTransferSelectedSessions({});
  };

  const cancelTransferMode = () => {
    setTransferMode(false);
    setTransferSelectedGroups({});
    setTransferSelectedBranches({});
    setTransferSelectedSessions({});
  };

  const startMultiMode = () => {
    setMultiMode(true);
    setMultiSelectedGroups({});
    setMultiSelectedBranches({});
    setMultiSelectedSessions({});
  };

  const cancelMultiMode = () => {
    setMultiMode(false);
    setMultiSelectedGroups({});
    setMultiSelectedBranches({});
    setMultiSelectedSessions({});
  };

  const openSelectedAsMux = async () => {
    const selectedSessionIds = new Set<string>();
    for (const [id, on] of Object.entries(multiSelectedSessionsRef.current)) if (on) selectedSessionIds.add(id);
    for (const [id, on] of Object.entries(ctrlSelectedSessionsRef.current)) if (on) selectedSessionIds.add(id);
    if (selectedSessionIds.size === 0) {
      for (const [g, on] of Object.entries(multiSelectedGroupsRef.current)) {
        if (!on) continue;
        const node = findNodeInForest(groupForest, g);
        if (node) for (const id of collectIdsUnderNode(node)) selectedSessionIds.add(id);
      }
      for (const [pk, on] of Object.entries(multiSelectedBranchesRef.current)) {
        if (!on) continue;
        const node = findNodeInForest(groupForest, pk);
        if (node) for (const id of collectIdsUnderNode(node)) selectedSessionIds.add(id);
      }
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
          password: session.password,
          forwardX11: session.forwardX11,
          forwardX11Trusted: session.forwardX11Trusted,
          jumpProxy: session.jumpProxy,
          jumpIdentityFile: session.jumpIdentityFile,
          jumpProxies: session.jumpProxies?.map(j => {
            if (j.linkedSessionId) {
              const s = sessions.find(x => x.id === j.linkedSessionId);
              if (s) return { host: s.host, port: s.port, user: s.user, identityFile: s.identityFile };
            }
            return j;
          }),
          localForwards: session.localForwards,
          localForwardsList: session.localForwardsList,
          useTmux: !!session.useTmux,
          tmuxSession
        }
      });
      panes.push({ ptyId: res.id, title: session.name || session.host, sessionId: session.id });
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => window.setTimeout(r, 120));
    }
    if (panes.length === 0) return;
    const tab: Tab = { id: newId(), title: panes.map((p) => p.title).join(MUX_TAB_TITLE_SEP), layout: "mux", panes };
    setTabs((t) => [tab, ...t]);
    setActiveTabId(tab.id);
    cancelMultiMode();
    setCtrlSelectedSessions({});
  };

  const openSelectedAsTabs = async (ids?: string[]) => {
    let targetIds = ids;
    if (!targetIds || targetIds.length === 0) {
      const selected = new Set<string>();
      for (const [id, on] of Object.entries(multiSelectedSessionsRef.current)) if (on) selected.add(id);
      for (const [id, on] of Object.entries(ctrlSelectedSessionsRef.current)) if (on) selected.add(id);
      targetIds = Array.from(selected);
    }
    const targets = sessions.filter((s) => targetIds!.includes(s.id)).filter((s) => s.host);
    if (targets.length === 0) return;

    const needsVault = targets.some((s) => (s.authType ?? "password") === "password");
    if (needsVault) {
      const ok = await ensureVaultUnlocked();
      if (!ok) return;
    }
    
    for (const t of targets) {
      await openSshTabForSession(t);
    }
    cancelMultiMode();
    setCtrlSelectedSessions({});
  };

  const openSelectedAsMuxRef = useRef(openSelectedAsMux);
  openSelectedAsMuxRef.current = openSelectedAsMux;
  
  const openSelectedAsTabsRef = useRef(openSelectedAsTabs);
  openSelectedAsTabsRef.current = openSelectedAsTabs;

  useEffect(() => {
    const shouldIgnore = () => {
      const el = document.activeElement;
      if (!el) return false;
      if (el.closest(".terminalHost")) return false;
      const tag = String(el.tagName || "").toUpperCase();
      if (tag === "TEXTAREA" || tag === "SELECT") return true;
      if (tag === "INPUT") {
        const t = String((el as HTMLInputElement).type || "text").toLowerCase();
        if (t === "checkbox" || t === "radio" || t === "button" || t === "submit" || t === "reset" || t === "file")
          return false;
        return true;
      }
      if ((el as HTMLElement).isContentEditable) return true;
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // 1. Check for Ctrl+Shift+T restore
      const key = String(e.key || "").toLowerCase();
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === "t") {
         e.preventDefault();
         void restoreClosedTab();
         return;
      }

      const hasCtrlSelection = Object.values(ctrlSelectedSessionsRef.current).some(Boolean);
      
      // 2. Escape cancels multiMode AND ctrlSelected
      if (e.key === "Escape") {
        if (hasCtrlSelection) {
           e.preventDefault();
           e.stopPropagation();
           setCtrlSelectedSessions({});
           return;
        }
        if (multiMode) {
           e.preventDefault();
           e.stopPropagation();
           cancelMultiMode();
           return;
        }
      }

      // 3. Enter opens mux for multiMode OR ctrlSelected
      const isEnter = e.key === "Enter" || e.key === "NumpadEnter";
      if (isEnter) {
        if (shouldIgnore()) return;
        
        if (hasCtrlSelection) {
           e.preventDefault();
           e.stopPropagation();
           const ids = Object.keys(ctrlSelectedSessionsRef.current).filter(id => ctrlSelectedSessionsRef.current[id]);
           if (ids.length > 0 && openSelectedAsTabsRef.current) {
              void openSelectedAsTabsRef.current(ids);
           }
           setCtrlSelectedSessions({});
           return;
        }

        if (multiMode) {
           const hasMultiSel =
             Object.values(multiSelectedSessionsRef.current).some(Boolean) ||
             Object.values(multiSelectedGroupsRef.current).some(Boolean) ||
             Object.values(multiSelectedBranchesRef.current).some(Boolean);
           if (!hasMultiSel) return;
           e.preventDefault();
           e.stopPropagation();
           if (openSelectedAsMuxRef.current) void openSelectedAsMuxRef.current();
           return;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [multiMode, sessions]);


  const doExportSelected = async () => {
    const selectedSessionIds = new Set<string>();
    for (const [id, on] of Object.entries(transferSelectedSessions)) if (on) selectedSessionIds.add(id);

    const selectedGroups = new Set<string>();
    for (const [g, on] of Object.entries(transferSelectedGroups)) if (on) selectedGroups.add(g);

    for (const g of selectedGroups) {
      const node = findNodeInForest(groupForest, g);
      if (node) for (const id of collectIdsUnderNode(node)) selectedSessionIds.add(id);
    }
    for (const [pk, on] of Object.entries(transferSelectedBranches)) {
      if (!on) continue;
      const node = findNodeInForest(groupForest, pk);
      if (node) for (const id of collectIdsUnderNode(node)) selectedSessionIds.add(id);
    }

    const exportSessions = sessions
      .filter((s) => selectedSessionIds.has(s.id))
      .map((s) => {
        const out: any = { ...s };
        delete out.password;
        delete out.privateKey;
        delete out.jumpPassword;
        return out;
      });

    const exportGroups = [...new Set(exportSessions.map((s) => (s.group || "").trim() || "Без группы"))]
      .filter((g) => g !== "Без группы")
      .sort((a, b) => a.localeCompare(b, "ru"));

    const payload = {
      kind: "dmterm-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      groups: exportGroups,
      sessions: exportSessions,
      workspaces: workspaces || []
    };

    const res = await window.api.transferExport({
      data: payload,
      defaultName: `dmterm-export-${new Date().toISOString().slice(0, 10)}.json`
    });
    if (res?.ok) cancelTransferMode();
  };

  const exportAllConfig = async (password?: string) => {
    const exportSessions = sessions.map((s) => {
      const out: any = { ...s };
      delete out.password;
      delete out.privateKey;
      delete out.jumpPassword;
      return out;
    });

    const exportGroups = [...new Set(exportSessions.map((s) => (s.group || "").trim() || "Без группы"))]
      .filter((g) => g !== "Без группы")
      .sort((a, b) => a.localeCompare(b, "ru"));

    const payload = {
      kind: "dmterm-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      groups: exportGroups,
      sessions: exportSessions,
      workspaces: workspaces || [],
      identities: savedIdentities || []
    };

    const res = await window.api.transferExport({
      data: payload,
      defaultName: `dmterm-export-${new Date().toISOString().slice(0, 10)}.json`,
      password: password?.trim() ? password.trim() : undefined
    });
    if (res?.ok) {
      setToast(password?.trim() ? "Конфигурация успешно экспортирована (с паролем)" : "Конфигурация успешно экспортирована");
      window.setTimeout(() => setToast(""), 2200);
    } else if (res?.error && res.error !== "cancelled") {
      setToast(`Ошибка экспорта: ${res.error}`);
      window.setTimeout(() => setToast(""), 3500);
    }
  };

  const mapImportedRawSession = (s: any, existingIds: Set<string>, makeId: () => string): Session => {
    const id = !s?.id || existingIds.has(String(s.id)) ? makeId() : String(s.id);
    existingIds.add(id);
    const mergedGroup = mergeLegacyGroup({
      id,
      name: "",
      host: "",
      group: typeof s?.group === "string" ? s.group : "",
      subgroup: typeof s?.subgroup === "string" ? s.subgroup : undefined
    } as Session);
    return {
      id,
      name: String(s?.name || ""),
      group: mergedGroup,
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
      localForwards: typeof s?.localForwards === "string" ? s.localForwards : "",
      useTmux: !!s?.useTmux,
      tmuxSession: typeof s?.tmuxSession === "string" ? s.tmuxSession : undefined,
      sftpIdentityFile: typeof s?.sftpIdentityFile === "string" ? s.sftpIdentityFile : undefined,
      password: typeof s?.password === "string" ? s.password : undefined,
      jumpPassword: typeof s?.jumpPassword === "string" ? s.jumpPassword : undefined,
      privateKey: typeof s?.privateKey === "string" ? s.privateKey : undefined,
      jumpProxies: Array.isArray(s?.jumpProxies) ? s.jumpProxies : undefined,
      localForwardsList: Array.isArray(s?.localForwardsList) ? s.localForwardsList : undefined,
      dynamicForward: typeof s?.dynamicForward === "string" ? s.dynamicForward : undefined,
      forwardAgent: !!s?.forwardAgent,
      serverAliveInterval: typeof s?.serverAliveInterval === "number" ? s.serverAliveInterval : undefined,
      serverAliveCountMax: typeof s?.serverAliveCountMax === "number" ? s.serverAliveCountMax : undefined
    };
  };

  /** Проверка на идентичность/дубликат сессии */
  const isDuplicateSession = (imported: any, existingList: Session[]): boolean => {
    const impHost = String(imported.host || "").trim().toLowerCase();
    const impPort = Number(imported.port) || 22;
    const impUser = String(imported.user || "").trim().toLowerCase();
    const impGroup = String(imported.group || "").trim().toLowerCase();
    const impName = String(imported.name || "").trim().toLowerCase();

    return existingList.some((s) => {
      if (imported.id && s.id === imported.id) return true;
      const sHost = String(s.host || "").trim().toLowerCase();
      const sPort = Number(s.port) || 22;
      const sUser = String(s.user || "").trim().toLowerCase();
      const sGroup = String(s.group || "").trim().toLowerCase();
      const sName = String(s.name || "").trim().toLowerCase();

      if (impHost && sHost && impHost === sHost && impPort === sPort && impUser === sUser && impGroup === sGroup) {
        if (!impName || !sName || impName === sName) return true;
      }
      return false;
    });
  };

  /** Импорт сессий из экспорта DMTerm/AstraTerm или фрагмента конфига `{ version?, groups?, sessions? }`. */
  const applyImportedSessionsPayload = async (
    data: any
  ): Promise<{ ok: true; count: number; mergedGroups: number; skipped?: number } | { ok: false; reason: string }> => {
    if (!data || typeof data !== "object") return { ok: false, reason: "empty" };
    if (data.kind === "dmterm-commands") return { ok: false, reason: "commands_file" };

    const exportKind = data.kind === "dmterm-export" || data.kind === "astraterm-export";
    if (exportKind && !Array.isArray(data.sessions)) return { ok: false, reason: "no_sessions" };

    const sessionList: any[] = Array.isArray(data.sessions) ? data.sessions : [];
    const groupFromData = Array.isArray(data.groups)
      ? data.groups.filter((g: unknown): g is string => typeof g === "string" && g.trim().length > 0)
      : [];

    if (!exportKind && sessionList.length === 0 && groupFromData.length === 0) {
      return { ok: false, reason: "no_sessions" };
    }

    if (Array.isArray(data.workspaces) && data.workspaces.length > 0) {
      setWorkspaces((prev) => {
        const existingWsIds = new Set(prev.map((w) => w.id));
        const newWs = data.workspaces.filter((w: any) => w && w.id && !existingWsIds.has(w.id));
        const combined = [...prev, ...newWs];
        try {
          localStorage.setItem("dmterm:workspaces", JSON.stringify(combined));
        } catch {}
        return combined;
      });
    }

    // Filter out duplicates (Ticket #63)
    const nonDuplicateList: any[] = [];
    let skippedDuplicates = 0;
    for (const raw of sessionList) {
      if (isDuplicateSession(raw, sessions) || isDuplicateSession(raw, nonDuplicateList)) {
        skippedDuplicates++;
      } else {
        nonDuplicateList.push(raw);
      }
    }

    const existingIds = new Set(sessions.map((s) => s.id));
    const makeId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const importedSessions: Session[] = nonDuplicateList.map((s) => mapImportedRawSession(s, existingIds, makeId));

    const nextSessions = [...sessions, ...importedSessions];
    const nextGroups = [
      ...new Set([
        ...groups,
        ...groupFromData,
        ...importedSessions.map((s) => (s.group || "").trim()).filter(Boolean)
      ])
    ];
    await persist(nextSessions, nextGroups);
    return { ok: true, count: importedSessions.length, mergedGroups: groupFromData.length, skipped: skippedDuplicates };
  };

  const doImport = async () => {
    const res = await window.api.transferImport();
    if (!res || !res.ok) {
      if (res && !res.ok && res.error === "unknown_format") {
        const hint = res.path ? ` (${res.path})` : "";
        setToast(`Не удалось разобрать файл: нужен JSON DMTerm или OpenSSH config${hint}`);
        window.setTimeout(() => setToast(""), 3800);
      }
      return;
    }
    if (res.encrypted && res.envelope) {
      setDecryptImportModal({ envelope: res.envelope, path: res.path || "" });
      setDecryptImportPassword("");
      setDecryptImportError(null);
      return;
    }
    if (!res.data) return;
    const out = await applyImportedSessionsPayload(res.data);
    if (!out.ok) {
      const msg =
        out.reason === "commands_file"
          ? "Это файл команд (dmterm-commands), не список сессий"
          : "В файле нет сессий для импорта";
      setToast(msg);
      window.setTimeout(() => setToast(""), 2400);
      return;
    }
    setToast(
      out.count > 0
        ? `Импорт сессий: ${out.count}${out.mergedGroups ? `, групп: ${out.mergedGroups}` : ""}`
        : out.mergedGroups > 0
          ? `Добавлено групп: ${out.mergedGroups}`
          : "Импорт выполнен"
    );
    window.setTimeout(() => setToast(""), 2400);
  };

  const [sshImportModal, setSshImportModal] = useState<{
    open: boolean;
    filePath: string;
    sessions: any[];
    groupName: string;
  } | null>(null);

  const startImportSshConfig = async () => {
    const res = await window.api.transferImportSshConfig();
    if (!res.ok) {
      if (res.error === "cancelled") return;
      if (res.error === "no_hosts") {
        setToast("В выбранном файле не найдено подключений (Host)");
        window.setTimeout(() => setToast(""), 3000);
        return;
      }
      setToast(`Ошибка импорта: ${res.error || "неизвестная ошибка"}`);
      window.setTimeout(() => setToast(""), 3000);
      return;
    }
    if (!res.sessions || res.sessions.length === 0) {
      setToast("В выбранном файле не найдено подключений для импорта");
      window.setTimeout(() => setToast(""), 3000);
      return;
    }
    setSshImportModal({
      open: true,
      filePath: res.path,
      sessions: res.sessions,
      groupName: "SSH Config"
    });
  };

  const handleConfirmSshImport = async () => {
    if (!sshImportModal) return;
    const targetGroup = sshImportModal.groupName.trim() || "SSH Config";
    const rawList = sshImportModal.sessions;
    const existingIds = new Set(sessions.map((s) => s.id));
    const makeId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

    // Filter out duplicate hosts from ssh config (Ticket #63)
    const nonDuplicateRaw: any[] = [];
    let skippedDuplicates = 0;
    for (const s of rawList) {
      const candidate = { ...s, group: targetGroup };
      if (isDuplicateSession(candidate, sessions) || isDuplicateSession(candidate, nonDuplicateRaw)) {
        skippedDuplicates++;
      } else {
        nonDuplicateRaw.push(s);
      }
    }

    if (nonDuplicateRaw.length === 0 && rawList.length > 0) {
      setSshImportModal(null);
      setToast(`Все хосты (${rawList.length}) уже добавлены в список, дубликаты пропущены.`);
      window.setTimeout(() => setToast(""), 3000);
      return;
    }

    const importedSessions: Session[] = nonDuplicateRaw.map((s) => {
      const mapped = mapImportedRawSession(s, existingIds, makeId);
      mapped.group = targetGroup;
      delete (mapped as any).subgroup;
      return mapped;
    });

    const nextSessions = [...sessions, ...importedSessions];
    const nextGroups = [
      ...new Set([
        ...groups,
        targetGroup
      ])
    ];
    await persist(nextSessions, nextGroups);
    setSshImportModal(null);
    setToast(`Импортировано серверов: ${importedSessions.length} в группу «${targetGroup}»`);
    window.setTimeout(() => setToast(""), 2800);
  };

  const [csvImportModal, setCsvImportModal] = useState<{
    open: boolean;
    groupName: string;
    csvText: string;
    filePath?: string;
  } | null>(null);

  const openCsvImportModal = (initialText = "", filePath = "") => {
    setCsvImportModal({
      open: true,
      groupName: "CSV Import",
      csvText: initialText,
      filePath
    });
  };

  const handlePickCsvFile = async () => {
    const res = await window.api.transferImportCsv();
    if (!res.ok) {
      if (res.error === "cancelled") return;
      setToast(`Ошибка открытия файла: ${res.error || "неизвестная ошибка"}`);
      return;
    }
    openCsvImportModal(res.content || "", res.path || "");
  };

  const handleConfirmCsvImport = async () => {
    if (!csvImportModal) return;
    const targetGroup = csvImportModal.groupName.trim() || "CSV Import";
    const rawList = parseSessionsFromCsv(csvImportModal.csvText);
    if (rawList.length === 0) {
      setToast("В тексте или файле CSV не найдено хостов для импорта");
      return;
    }

    const nonDuplicate: Session[] = [];
    let skippedDuplicates = 0;
    for (const item of rawList) {
      const candidate: Session = {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        name: item.name,
        host: item.host,
        port: item.port || 22,
        user: item.user || "",
        group: targetGroup,
        authType: "password",
        kind: item.kind || "ssh"
      };
      if (isDuplicateSession(candidate, sessions) || isDuplicateSession(candidate, nonDuplicate)) {
        skippedDuplicates++;
      } else {
        nonDuplicate.push(candidate);
      }
    }

    if (nonDuplicate.length === 0) {
      setToast("Все хосты из CSV уже существуют в конфигурации (пропущены дубликаты)");
      setCsvImportModal(null);
      return;
    }

    const nextSessions = [...sessions, ...nonDuplicate];
    const nextGroups = [
      ...new Set([
        ...groups,
        targetGroup
      ])
    ];
    await persist(nextSessions, nextGroups);
    setSessions(nextSessions);
    setGroups(nextGroups);
    setCsvImportModal(null);
    const msg = skippedDuplicates > 0
      ? `Импортировано серверов: ${nonDuplicate.length} (пропущено дубликатов: ${skippedDuplicates}) в группу «${targetGroup}»`
      : `Импортировано серверов: ${nonDuplicate.length} в группу «${targetGroup}»`;
    setToast(msg);
    window.setTimeout(() => setToast(""), 3500);
  };

  const openSpiceFile = async (filePath?: string) => {
    try {
      const res = await (window as any).api?.spiceOpenFile?.(filePath ? { filePath } : undefined);
      if (!res?.ok) {
        if (res?.error === "cancelled") return;
        setToast(`Ошибка открытия SPICE файла: ${res?.error || "неизвестная ошибка"}`);
        return;
      }
      const title = res.config?.title || "SPICE Session";
      const tab: Tab = {
        id: newId(),
        title: `[SPICE] ${title}`,
        panes: [{
          ptyId: newId(),
          title,
          kind: "spice",
          spiceConfig: res.config,
          spiceFilePath: res.filePath,
          spiceNativeCommand: res.nativeCommand,
          spiceNativeError: res.nativeError,
          spiceLaunchedNative: res.launchedNative
        }]
      };
      setTabs((t) => [tab, ...t]);
      setActiveTabId(tab.id);
      if (res.launchedNative) {
        setToast(`🚀 Запущено подключение SPICE к «${title}» через remote-viewer`);
      } else {
        setToast(`📄 Файл SPICE «${title}» загружен`);
      }
    } catch (err: any) {
      setToast(`Ошибка: ${err?.message || err}`);
    }
  };

  const openSpiceContent = async (content: string, title?: string) => {
    try {
      const res = await (window as any).api?.spiceOpenContent?.({ content, title });
      if (!res?.ok) {
        setToast(`Ошибка разбора SPICE конфигурации: ${res?.error || "неизвестная ошибка"}`);
        return;
      }
      const vmTitle = res.config?.title || title || "SPICE Session";
      const tab: Tab = {
        id: newId(),
        title: `[SPICE] ${vmTitle}`,
        panes: [{
          ptyId: newId(),
          title: vmTitle,
          kind: "spice",
          spiceConfig: res.config,
          spiceFilePath: res.filePath,
          spiceNativeCommand: res.nativeCommand,
          spiceNativeError: res.nativeError,
          spiceLaunchedNative: res.launchedNative
        }]
      };
      setTabs((t) => [tab, ...t]);
      setActiveTabId(tab.id);
      if (res.launchedNative) {
        setToast(`🚀 Запущено подключение SPICE к «${vmTitle}» через remote-viewer`);
      } else {
        setToast(`📄 Конфигурация SPICE «${vmTitle}» загружена`);
      }
      setSpicePasteModalOpen(false);
      setSpicePasteText("");
    } catch (err: any) {
      setToast(`Ошибка: ${err?.message || err}`);
    }
  };

  const loadRecentSpiceFiles = async () => {
    try {
      const res = await (window as any).api?.spiceScanRecent?.();
      if (res?.ok && Array.isArray(res.files)) {
        setSpiceRecentFiles(res.files);
      }
    } catch {}
  };

  const openRdpFile = async (filePath?: string) => {
    try {
      const res = await (window as any).api?.rdpOpenFile?.(filePath ? { filePath } : undefined);
      if (!res?.ok) {
        if (res?.error === "cancelled") return;
        setToast(`Ошибка открытия RDP файла: ${res?.error || "неизвестная ошибка"}`);
        return;
      }
      const title = res.config?.title || res.config?.fullAddress || "RDP Session";
      const tab: Tab = {
        id: newId(),
        title: `[RDP] ${title}`,
        panes: [{
          ptyId: newId(),
          title,
          kind: "rdp",
          rdpConfig: res.config,
          rdpFilePath: res.filePath,
          rdpNativeCommand: res.nativeCommand,
          rdpNativeError: res.nativeError,
          rdpLaunchedNative: res.launchedNative
        }]
      };
      setTabs((t) => [tab, ...t]);
      setActiveTabId(tab.id);
      setToast(`🖥️ Открыта встроенная RDP сессия «${title}»`);
    } catch (err: any) {
      setToast(`Ошибка: ${err?.message || err}`);
    }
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
    if (!res?.ok) {
      if (res?.error === "unknown_format") {
        setToast("Файл не похож ни на JSON команд, ни на SSH config");
        window.setTimeout(() => setToast(""), 2800);
      }
      return;
    }
    if (!res.data) return;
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


  const moveSessionsToGroupPath = useCallback(
    (sessionIds: string[], targetPathKey: string) => {
      const stored = pathKeyToStoredGroup(targetPathKey);
      let changed = false;
      const next = sessions.map((sess) => {
        if (!sessionIds.includes(sess.id)) return sess;
        if (sessionPathKey(sess) === targetPathKey) return sess;
        changed = true;
        const u = { ...sess, group: stored } as Session;
        delete (u as any).subgroup;
        return u;
      });
      if (!changed) return;
      const nextGroups = stored && !groups.includes(stored) ? [stored, ...groups] : groups;
      void persist(next, nextGroups);
    },
    [sessions, groups]
  );
  
  const moveSessionToGroupPath = useCallback(

    (sessionId: string, targetPathKey: string) => {
      const s = sessions.find((x) => x.id === sessionId);
      if (!s) return;
      if (sessionPathKey(s) === targetPathKey) return;
      const stored = pathKeyToStoredGroup(targetPathKey);
      const next = sessions.map((sess) => {
        if (sess.id !== sessionId) return sess;
        const u = { ...sess, group: stored } as Session;
        delete (u as any).subgroup;
        return u;
      });
      const nextGroups = stored && !groups.includes(stored) ? [stored, ...groups] : groups;
      void persist(next, nextGroups);
    },
    [sessions, groups]
  );

  const handleReorderGroups = useCallback(
    (draggedPathKey: string, targetPathKey: string, position: "before" | "after" = "before") => {
      if (!draggedPathKey || !targetPathKey || draggedPathKey === targetPathKey) return;
      const visiblePaths: string[] = [];
      const collectForestPaths = (nodes: typeof groupForest) => {
        for (const n of nodes) {
          const stored = normalizeGroupPath(pathKeyToStoredGroup(n.pathKey));
          if (stored && !visiblePaths.includes(stored)) visiblePaths.push(stored);
          if (n.children && n.children.length) collectForestPaths(n.children);
        }
      };
      collectForestPaths(groupForest);

      const reordered = reorderGroupBranch(groups, visiblePaths, draggedPathKey, targetPathKey, position);
      setGroups(reordered);
      void persist(sessions, reordered);
    },
    [groups, groupForest, persist, sessions, setGroups]
  );

  const handleReorderSessions = useCallback(
    (draggedIds: string[], targetId: string, position: "before" | "after") => {
      if (!draggedIds.length || !targetId || draggedIds.includes(targetId)) return;
      const targetSession = sessions.find((s) => s.id === targetId);
      if (!targetSession) return;

      const targetGroup = targetSession.group || "";
      const draggedSet = new Set(draggedIds);
      const draggedObjects = sessions.filter((s) => draggedSet.has(s.id));
      if (!draggedObjects.length) return;

      const updatedDragged = draggedObjects.map((s) => ({
        ...s,
        group: targetGroup
      }));

      const remaining = sessions.filter((s) => !draggedSet.has(s.id));
      const targetIdx = remaining.findIndex((s) => s.id === targetId);
      if (targetIdx < 0) return;

      const insertIdx = position === "after" ? targetIdx + 1 : targetIdx;
      const nextSessions = [
        ...remaining.slice(0, insertIdx),
        ...updatedDragged,
        ...remaining.slice(insertIdx)
      ];

      setSessions(nextSessions);
      void persist(nextSessions, groups);
    },
    [sessions, groups, persist, setSessions]
  );

  const sidebarTreeProps = useMemo(
    () => ({
      sessions: filteredSessions,
      groupForest,
      searchQuery: normalizedSearch,
      activeSessionId,
      setActiveSessionId,
      openSshTabForSession,
      setSessionMenu,
      setGroupMenu,
      setSessionTmuxEnabled,
      transferMode,
      multiMode,
      transferSelectedGroups,
      transferSelectedSessions,
      setTransferSelectedSessions,
      multiSelectedGroups,
      multiSelectedSessions,
      setMultiSelectedSessions,
      ctrlSelectedSessions,
      setCtrlSelectedSessions,
      transferSelectedBranches,
      multiSelectedBranches,
      setGroupSelected,
      setMultiGroupSelected,
      setTransferBranchSelected,
      setMultiBranchSelected,
      collapsedGroups,
      setCollapsedGroups,
      collapsedBranches,
      setCollapsedBranches,
      moveSessionToGroupPath,
      moveSessionsToGroupPath,
      onReorderGroups: handleReorderGroups,
      onReorderSessions: handleReorderSessions
    }),
    [
      sessions,
      groupForest,
      activeSessionId,
      openSshTabForSession,
      setSessionTmuxEnabled,
      transferMode,
      multiMode,
      transferSelectedGroups,
      transferSelectedSessions,
      multiSelectedGroups,
      multiSelectedSessions,
      transferSelectedBranches,
      multiSelectedBranches,
      setGroupSelected,
      setMultiGroupSelected,
      setTransferBranchSelected,
      setMultiBranchSelected,
      collapsedGroups,
      collapsedBranches,
      moveSessionToGroupPath,
      moveSessionsToGroupPath,
      handleReorderGroups,
      handleReorderSessions
    ]
  );

  return (
    <div
      className={`app ${sidebarCollapsed ? "sidebarCollapsed" : ""} ${hideSensitiveData ? "privacyHidden" : ""}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
        }
      }}
      onDrop={async (e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          const f = e.dataTransfer.files[0];
          const p = (f as any).path;
          if (p) {
            e.preventDefault();
            e.stopPropagation();
            if (p.toLowerCase().endsWith(".rdp")) {
              await openRdpFile(p);
            } else {
              await openSpiceFile(p);
            }
          }
        }
      }}
    >
      {toast ? (
        <div
          className="toast"
          onClick={() => setToast("")}
          style={{ cursor: "pointer" }}
          title="Нажмите, чтобы скрыть"
        >
          {toast}
        </div>
      ) : null}
      <div className="topMenuBar" role="menubar" aria-label="Application menu">
        {(["file", "edit", "view", "window", "keychain", "settings", "help"] as const).map((id) => (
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
            {id === "file" ? t("Файл", "File") :
             id === "edit" ? t("Правка", "Edit") :
             id === "view" ? t("Вид", "View") :
             id === "window" ? t("Окно", "Window") :
             id === "keychain" ? t("Связка ключей", "Keychain") :
             id === "settings" ? t("Настройки", "Settings") :
             t("Справка", "Help")}
          </button>
        ))}
        <button
          type="button"
          className="topMenuBtn langSwitchBtn"
          style={{ marginLeft: "auto", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 5 }}
          onClick={() => toggleLang()}
          title={t("Переключить язык (RU / EN)", "Switch language (RU / EN)")}
        >
          <span style={{ fontSize: 13 }}>{lang === "ru" ? "🇷🇺 RU" : "🇬🇧 EN"}</span>
        </button>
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
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  setShowExportModal(true);
                  setExportMode("plain");
                  setExportPassword("");
                  setExportPasswordConfirm("");
                  setExportModalError(null);
                }}
              >
                {t("Экспорт конфигурации (JSON)…", "Export configuration (JSON)…")}
              </button>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  void doImport();
                }}
              >
                {t("Импорт конфигурации (JSON)…", "Import configuration (JSON)…")}
              </button>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  void startImportSshConfig();
                }}
              >
                {t("Импорт файла SSH…", "Import SSH file…")}
              </button>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  openCsvImportModal();
                }}
              >
                {t("Импорт из CSV…", "Import from CSV…")}
              </button>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  void openSpiceFile();
                }}
              >
                {t("Открыть SPICE файл…", "Open SPICE file…")}
              </button>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  void openRdpFile();
                }}
              >
                {t("Открыть RDP файл…", "Open RDP file…")}
              </button>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  setSpicePasteModalOpen(true);
                  void loadRecentSpiceFiles();
                }}
              >
                {t("Подключение SPICE (Proxmox)…", "SPICE Connection (Proxmox)…")}
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("app:quit"))}>
                {t("Выход", "Exit")}
              </button>
            </>
          ) : topMenuOpen === "edit" ? (
            <>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:undo"))}>
                {t("Отменить", "Undo")}
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:redo"))}>
                {t("Повторить", "Redo")}
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:cut"))}>
                {t("Вырезать", "Cut")}
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:copy"))}>
                {t("Копировать", "Copy")}
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:paste"))}>
                {t("Вставить", "Paste")}
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("edit:selectAll"))}>
                {t("Выделить всё", "Select all")}
              </button>
            </>
          ) : topMenuOpen === "view" ? (
            <>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:reload"))}>
                {t("Перезагрузить", "Reload")}
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:forceReload"))}>
                {t("Принудительная перезагрузка", "Force reload")}
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:toggleDevTools"))}>
                {t("Инструменты разработчика", "Toggle DevTools")}
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:resetZoom"))}>
                {t("Сбросить масштаб", "Reset zoom")}
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:zoomIn"))}>
                {t("Увеличить", "Zoom in")}
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:zoomOut"))}>
                {t("Уменьшить", "Zoom out")}
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("view:toggleFullscreen"))}>
                {t("Полноэкранный режим", "Toggle fullscreen")}
              </button>
              <div className="topMenuSep" />
              <button className="topMenuItem" onClick={() => {
                setTopMenuOpen(null);
                const next = appTheme === "dark" ? "light" : "dark";
                setAppTheme(next);
                localStorage.setItem("dmterm:ui:theme", next);
              }}>
                {appTheme === "dark" ? t("Светлая тема", "Light theme") : t("Темная тема", "Dark theme")}
              </button>
            </>
          ) : topMenuOpen === "window" ? (
            <>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("window:minimize"))}>
                {t("Свернуть", "Minimize")}
              </button>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("window:close"))}>
                {t("Закрыть", "Close")}
              </button>
            </>
          ) : topMenuOpen === "keychain" ? (
            <>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  void refreshIdentityCandidates();
                  setKeychainKeysOpen(true);
                }}
              >
                {t("SSH ключи (Keys)…", "SSH Keys…")}
              </button>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  refreshIdentities();
                  setKeychainIdentitiesOpen(true);
                }}
              >
                {t("Пользователи (Identities)…", "Users (Identities)…")}
              </button>
            </>
          ) : topMenuOpen === "settings" ? (
            <>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  setMasterChangeError(undefined);
                  setMasterChangeOld("");
                  setMasterChangeNew1("");
                  setMasterChangeNew2("");
                  setChangeMasterOpen(true);
                }}
              >
                {t("Сменить мастер-пароль…", "Change master password…")}
              </button>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  setScreenLockDraftMin(screenLockMinutes);
                  setScreenLockModalOpen(true);
                }}
              >
                {t("Автоблокировка экрана", "Screen auto-lock")} ({screenLockMinutes === 0 ? t("откл.", "off") : `${screenLockMinutes} ${t("мин", "min")}`})…
              </button>
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  setServerAliveDraftSec(globalServerAliveInterval);
                  setServerAliveModalOpen(true);
                }}
              >
                {t("Таймаут сессии SSH", "SSH session timeout")} (KeepAlive: ${globalServerAliveInterval}{t("с", "s")})…
              </button>
              <div className="topMenuSep" />
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  setHideSensitiveData((v) => !v);
                }}
                title={t(
                  "Размыть названия рабочих пространств, групп и серверов для демонстрации экрана",
                  "Blur workspace, group, and server names for screen sharing"
                )}
              >
                {hideSensitiveData ? "✓ " : ""}{t("Скрыть данные", "Hide data")}
              </button>
              <div className="topMenuSep" />
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  toggleLang();
                }}
              >
                {lang === "ru" ? "Язык: Русский (переключить на English)" : "Language: English (switch to Russian)"}
              </button>
              <div className="topMenuSep" />
              <button
                className="topMenuItem"
                onClick={() => {
                  setTopMenuOpen(null);
                  void lockScreenNow();
                }}
              >
                {t("Заблокировать экран сейчас", "Lock screen now")}
              </button>
            </>
          ) : (
            <>
              <button className="topMenuItem" onClick={() => (setTopMenuOpen(null), runMenuCmd("help:about"))}>
                {t("О программе DMTerm", "About DMTerm")}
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
      {configBootPending ? (
        <div className="modalOverlay" style={{ zIndex: 20000 }}>
          <div className="modal" style={{ maxWidth: 420 }}>
            <div className="modalTitle">
              <b>Загрузка конфигурации…</b>
              <span className="muted" style={{ fontSize: 12 }}>
                чтение списка сессий и хранилища
              </span>
            </div>
          </div>
        </div>
      ) : null}
      {vaultModal ? (
        <div className="modalOverlay" style={{ backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)", background: "rgba(0, 0, 0, 0.78)" }}>
          <div className="modal">
            <div className="modalTitle">
              <b>{vaultModal.mode === "setup" ? t("Создать хранилище (мастер‑пароль)", "Create Vault (Master Password)") : t("Разблокировать хранилище", "Unlock Vault")}</b>
              <span className="muted" style={{ fontSize: 12 }}>
                {vaultModal.mode === "setup" ? t("пароли/ключи будут шифроваться", "passwords and keys will be encrypted") : t("нужно для паролей/ключей", "required for passwords and keys")}
              </span>
            </div>
            <div className="row">
              <div className="field">
                <label>{t("Мастер‑пароль", "Master Password")}</label>
                <input
                  ref={vaultPw1Ref}
                  type="password"
                  value={vaultPw1}
                  onChange={(e) => setVaultPw1(e.target.value)}
                  placeholder={t("введите пароль", "enter password")}
                  onKeyDown={onVaultKeyDown}
                  autoFocus
                  disabled={isVaultLoading}
                />
              </div>
              {vaultModal.mode === "setup" ? (
                <div className="field">
                  <label>{t("Повторите пароль", "Repeat password")}</label>
                  <input
                    type="password"
                    value={vaultPw2}
                    onChange={(e) => setVaultPw2(e.target.value)}
                    placeholder={t("повторите пароль", "repeat password")}
                    onKeyDown={onVaultKeyDown}
                    disabled={isVaultLoading}
                  />
                </div>
              ) : null}
              {vaultModal.error ? (
                <div className="muted" style={{ color: "rgba(255,77,79,0.9)", fontSize: 12 }}>
                  {vaultModal.error}
                </div>
              ) : null}
              <div className="modalActions">
                <button
                  className="btn secondary"
                  disabled={isVaultLoading}
                  onClick={() => {
                    setVaultModal(null);
                    setVaultPw1("");
                    setVaultPw2("");
                  }}
                >
                  {t("Позже", "Later")}
                </button>
                <button className="btn" disabled={isVaultLoading} onClick={() => void onVaultSubmit()}>
                  {isVaultLoading ? t("Ожидание...", "Waiting...") : vaultModal.mode === "setup" ? t("Создать", "Create") : t("Разблокировать", "Unlock")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {idleLockOpen ? (
        <div className="modalOverlay" style={{ zIndex: 10050, backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)", background: "rgba(0, 0, 0, 0.85)" }}>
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
                  disabled={isVaultLoading}
                />
              </div>
              {idleLockError ? (
                <div className="muted" style={{ color: "rgba(255,77,79,0.9)", fontSize: 12 }}>
                  {idleLockError}
                </div>
              ) : null}
              <div className="modalActions">
                <button className="btn" disabled={isVaultLoading} onClick={() => void onIdleLockSubmit()}>
                  {isVaultLoading ? "Ожидание..." : "Разблокировать"}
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
      {sshImportModal ? (
        <div className="modalOverlay" style={{ zIndex: 10050, backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)", background: "rgba(0,0,0,0.78)" }}>
          <div className="modal" style={{ maxWidth: 480 }}>
            <div className="modalTitle">
              <b>Импорт конфигурации SSH</b>
              <span className="muted" style={{ fontSize: 12, wordBreak: "break-all" }}>
                {sshImportModal.filePath}
              </span>
            </div>
            <div className="row">
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                Найдено подключений (Host) для импорта: <b>{sshImportModal.sessions.length}</b>.
              </div>
              <div className="field" style={{ marginTop: 10 }}>
                <label>Имя группы для всех подключений внутри этого файла:</label>
                <input
                  autoFocus
                  type="text"
                  value={sshImportModal.groupName}
                  onChange={(e) => setSshImportModal((m) => (m ? { ...m, groupName: e.target.value } : m))}
                  placeholder="SSH Config"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleConfirmSshImport();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setSshImportModal(null);
                    }
                  }}
                />
              </div>
              <div className="modalActions" style={{ marginTop: 14 }}>
                <button className="btn secondary" onClick={() => setSshImportModal(null)}>
                  Отмена
                </button>
                <button className="btn" onClick={() => void handleConfirmSshImport()}>
                  Импортировать
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {csvImportModal ? (
        <div className="modalOverlay" style={{ zIndex: 10050, backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)", background: "rgba(0,0,0,0.78)" }}>
          <div className="modal" style={{ maxWidth: 540 }}>
            <div className="modalTitle" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <b>Импорт хостов из CSV</b>
              {csvImportModal.filePath && (
                <span className="muted" style={{ fontSize: 11, maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {csvImportModal.filePath}
                </span>
              )}
            </div>
            <div className="row" style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
              <div style={{ fontSize: 12, color: appTheme === "light" ? "#334155" : "var(--text-secondary, #94a3b8)", lineHeight: 1.5 }}>
                {t("Пример структуры файла (разделитель — точка с запятой «;»):", "File structure example (delimiter is semicolon ';'):")}
                <pre style={{
                  background: appTheme === "light" ? "#f1f5f9" : "rgba(0,0,0,0.35)",
                  color: appTheme === "light" ? "#0f172a" : "#58a6ff",
                  padding: "10px 12px",
                  borderRadius: 6,
                  marginTop: 6,
                  fontSize: 12,
                  lineHeight: "1.5",
                  fontWeight: 600,
                  fontFamily: "monospace",
                  userSelect: "all",
                  border: appTheme === "light" ? "1px solid #cbd5e1" : "1px solid rgba(255,255,255,0.12)"
                }}>
{`Name;Host;ConnectionType
server1-prod;server1.example.com;SSHShell
server2-test;192.168.0.2;SSHShell
server3-dev;192.168.0.3;SSHShell`}
                </pre>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button type="button" className="btn secondary" onClick={() => void handlePickCsvFile()} style={{ fontSize: 12 }}>
                  📁 Выбрать CSV-файл на диске…
                </button>
                <span style={{ fontSize: 12, color: appTheme === "light" ? "#475569" : "var(--text-secondary, #94a3b8)" }}>
                  {t("или вставьте текст ниже:", "or paste text below:")}
                </span>
              </div>

              <div className="field">
                <textarea
                  style={{ width: "100%", height: 110, fontFamily: "monospace", fontSize: 12, resize: "vertical" }}
                  placeholder="Вставьте содержимое CSV сюда или нажмите «Выбрать CSV-файл»..."
                  value={csvImportModal.csvText}
                  onChange={(e) => setCsvImportModal((m) => (m ? { ...m, csvText: e.target.value } : m))}
                />
              </div>

              <div style={{ fontSize: 12 }}>
                Найдено хостов для импорта: <b>{parseSessionsFromCsv(csvImportModal.csvText).length}</b>
              </div>

              <div className="field">
                <label>Имя группы для импортируемых хостов:</label>
                <input
                  type="text"
                  value={csvImportModal.groupName}
                  onChange={(e) => setCsvImportModal((m) => (m ? { ...m, groupName: e.target.value } : m))}
                  placeholder="CSV Import"
                />
              </div>

              <div className="modalActions" style={{ marginTop: 10, display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button className="btn secondary" onClick={() => setCsvImportModal(null)}>
                  Отмена
                </button>
                <button
                  className="btn"
                  disabled={parseSessionsFromCsv(csvImportModal.csvText).length === 0}
                  onClick={() => void handleConfirmCsvImport()}
                >
                  Импортировать ({parseSessionsFromCsv(csvImportModal.csvText).length})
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
      {renameBranchModal ? (
        <div className="modalOverlay" style={{ zIndex: 10050, backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)", background: "rgba(0,0,0,0.78)" }}>
          <div className="modal" style={{ maxWidth: 440 }}>
            <div className="modalTitle">
              <b>{t("Изменить имя ветки", "Rename branch")}</b>
              <span className="muted" style={{ fontSize: 12 }}>
                {formatPathDisplay(renameBranchModal.pathKey)}
              </span>
            </div>
            <div className="row">
              <div className="field" style={{ marginTop: 8 }}>
                <label>{t("Новое имя ветки:", "New branch name:")}</label>
                <input
                  autoFocus
                  value={renameBranchInput}
                  onChange={(e) => setRenameBranchInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && renameBranchInput.trim() && renameBranchInput.trim() !== renameBranchModal.oldName) {
                      e.preventDefault();
                      const saveBtn = document.getElementById("dmterm-rename-branch-submit");
                      saveBtn?.click();
                    }
                  }}
                  placeholder={t("Введите новое название ветки", "Enter new branch name")}
                />
              </div>
              <div className="modalActions">
                <button
                  className="btn secondary"
                  onClick={() => {
                    setRenameBranchModal(null);
                    setRenameBranchInput("");
                  }}
                >
                  {t("Отмена", "Cancel")}
                </button>
                <button
                  id="dmterm-rename-branch-submit"
                  className="btn"
                  disabled={!renameBranchInput.trim() || renameBranchInput.trim() === renameBranchModal.oldName}
                  onClick={() => {
                    const m = renameBranchModal;
                    const newLeaf = renameBranchInput.trim().replace(/\|/g, "/");
                    const oldPk = m.pathKey;
                    const newPk = m.parentPrefix ? `${m.parentPrefix}|${newLeaf}` : newLeaf;

                    setRenameBranchModal(null);
                    setRenameBranchInput("");

                    const nextSessions = sessions.map((s) => {
                      const curKey = sessionPathKey(s);
                      if (curKey === oldPk) {
                        return { ...s, group: pathKeyToStoredGroup(newPk) };
                      }
                      if (curKey.startsWith(oldPk + "|")) {
                        const subSuffix = curKey.slice(oldPk.length + 1);
                        const updatedPk = `${newPk}|${subSuffix}`;
                        return { ...s, group: pathKeyToStoredGroup(updatedPk) };
                      }
                      return s;
                    });

                    const nextGroups = groups.map((g) => {
                      const normG = g.split("|").map((x) => x.trim()).join("|");
                      if (normG === oldPk) {
                        return pathKeyToStoredGroup(newPk);
                      }
                      if (normG.startsWith(oldPk + "|")) {
                        const subSuffix = normG.slice(oldPk.length + 1);
                        return pathKeyToStoredGroup(`${newPk}|${subSuffix}`);
                      }
                      return g;
                    });

                    void persist(nextSessions, nextGroups);
                    setToast(lang === "ru" ? `Ветка «${m.oldName}» переименована в «${newLeaf}»` : `Branch "${m.oldName}" renamed to "${newLeaf}"`);
                  }}
                >
                  {t("Сохранить", "Save")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {deleteBranchModal ? (
        <div className="modalOverlay" style={{ zIndex: 10050, backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)", background: "rgba(0,0,0,0.78)" }}>
          <div className="modal" style={{ maxWidth: 440 }}>
            <div className="modalTitle">
              <b style={{ color: "var(--danger, #ff4d4f)" }}>{t("Удалить ветку", "Delete branch")} «{deleteBranchModal.branchLeafName}»</b>
              <span className="muted" style={{ fontSize: 12 }}>
                {formatPathDisplay(deleteBranchModal.pathKey)}
              </span>
            </div>
            <div className="row">
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                {lang === "ru" ? `Ветка содержит ` : `Branch contains `}<b>{deleteBranchModal.count}</b>{lang === "ru" ? ` хост(ов).` : ` host(s).`}
                <br />
                {lang === "ru" ? "Все хосты в этой ветке и её подпапках будут " : "All hosts in this branch and subfolders will be "}<b>{t("безвозвратно удалены", "permanently deleted")}</b>.
              </div>
              <div className="field" style={{ marginTop: 8 }}>
                <label>{t("Для подтверждения введите имя ветки", "Type branch name to confirm")} (<b>{deleteBranchModal.branchLeafName}</b>):</label>
                <input
                  autoFocus
                  value={deleteBranchInput}
                  onChange={(e) => setDeleteBranchInput(e.target.value)}
                  placeholder={deleteBranchModal.branchLeafName}
                />
              </div>
              <div className="modalActions">
                <button
                  className="btn secondary"
                  onClick={() => {
                    setDeleteBranchModal(null);
                    setDeleteBranchInput("");
                  }}
                >
                  {t("Отмена", "Cancel")}
                </button>
                <button
                  className="btn danger"
                  disabled={deleteBranchInput.trim() !== deleteBranchModal.branchLeafName.trim()}
                  onClick={() => {
                    const pk = deleteBranchModal.pathKey;
                    setDeleteBranchModal(null);
                    setDeleteBranchInput("");
                    const toRemove = new Set(sessionsInSubtree(sessions, pk).map((s) => s.id));
                    const remainingSessions = sessions.filter((s) => !toRemove.has(s.id));
                    const remainingGroups = groups.filter((g) => {
                      const normG = g.split("|").map((x) => x.trim()).join("|");
                      return normG !== pk && !normG.startsWith(pk + "|");
                    });
                    void persist(remainingSessions, remainingGroups);
                    setToast(lang === "ru" ? `Ветка «${deleteBranchModal.branchLeafName}» удалена` : `Branch "${deleteBranchModal.branchLeafName}" deleted`);
                    window.setTimeout(() => setToast(""), 2000);
                  }}
                >
                  {t("Удалить ветку", "Delete branch")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {screenLockModalOpen ? (
        <div className="modalOverlay" style={{ zIndex: 10050, backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)", background: "rgba(0,0,0,0.78)" }}>
          <div className="modal" style={{ maxWidth: 380 }}>
            <div className="modalTitle">
              <b>{t("Автоблокировка экрана", "Screen Auto-Lock")}</b>
              <span className="muted" style={{ fontSize: 12 }}>
                {t("Блокировать интерфейс при отсутствии активности", "Lock interface after inactivity")}
              </span>
            </div>
            <div className="row">
              <div className="field">
                <label>{t("Таймаут неактивности", "Inactivity timeout")}</label>
                <select
                  value={screenLockDraftMin}
                  onChange={(e) => setScreenLockDraftMin(Number(e.target.value))}
                >
                  <option value={0}>{t("Отключено", "Disabled")}</option>
                  <option value={1}>{t("1 минута", "1 minute")}</option>
                  <option value={5}>{t("5 минут", "5 minutes")}</option>
                  <option value={15}>{t("15 минут", "15 minutes")}</option>
                  <option value={30}>{t("30 минут", "30 minutes")}</option>
                  <option value={60}>{t("1 час", "1 hour")}</option>
                </select>
              </div>
              <div className="modalActions">
                <button className="btn secondary" onClick={() => setScreenLockModalOpen(false)}>
                  {t("Отмена", "Cancel")}
                </button>
                <button
                  className="btn"
                  onClick={() => {
                    setScreenLockMinutes(screenLockDraftMin);
                    setScreenLockModalOpen(false);
                    setToast(screenLockDraftMin === 0 ? t("Автоблокировка отключена", "Auto-lock disabled") : (lang === "ru" ? `Автоблокировка: ${screenLockDraftMin} мин` : `Auto-lock: ${screenLockDraftMin} min`));
                    window.setTimeout(() => setToast(""), 1600);
                  }}
                >
                  {t("Применить", "Apply")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      <KeychainKeysModal
        open={keychainKeysOpen}
        onClose={() => setKeychainKeysOpen(false)}
        onKeysChanged={() => void refreshIdentityCandidates()}
        setToast={setToast}
      />
      {/* Modal: Export Config (Plain vs Encrypted) */}
      {showExportModal && (
        <div className="modalOverlay" style={{ zIndex: 12000 }}>
          <div className="modal" style={{ maxWidth: 440 }}>
            <div className="modalTitle">
              <b>Экспорт конфигурации</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Выберите формат экспорта сессий и настроек
              </span>
            </div>

            {exportModalError && (
              <div style={{ color: "rgba(255,77,79,0.9)", fontSize: 12, margin: "6px 0" }}>
                {exportModalError}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 10, margin: "14px 0" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="radio"
                  name="exportMode"
                  checked={exportMode === "plain"}
                  onChange={() => setExportMode("plain")}
                />
                <div>
                  <div style={{ fontWeight: 500, fontSize: 13 }}>Обычный JSON (без шифрования)</div>
                  <div className="muted" style={{ fontSize: 11 }}>Конфигурация сохраняется в открытом виде</div>
                </div>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="radio"
                  name="exportMode"
                  checked={exportMode === "encrypted"}
                  onChange={() => setExportMode("encrypted")}
                />
                <div>
                  <div style={{ fontWeight: 500, fontSize: 13 }}>Зашифрованный JSON (с паролем)</div>
                  <div className="muted" style={{ fontSize: 11 }}>Файл защищается надежным шифрованием AES-256-GCM</div>
                </div>
              </label>

              {exportMode === "encrypted" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6, paddingLeft: 22 }}>
                  <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, padding: "0 8px" }}>
                    <input
                      type={showExportPassword ? "text" : "password"}
                      placeholder="Пароль для шифрования"
                      value={exportPassword}
                      onChange={(e) => setExportPassword(e.target.value)}
                      style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "6px 0", outline: "none" }}
                    />
                    <button
                      type="button"
                      className="btn icon"
                      onClick={() => setShowExportPassword((v) => !v)}
                      style={{ background: "none", border: "none", cursor: "pointer", opacity: 0.7 }}
                    >
                      {showExportPassword ? "👁️" : "👁️‍🗨️"}
                    </button>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, padding: "0 8px" }}>
                    <input
                      type={showExportPassword ? "text" : "password"}
                      placeholder="Повторите пароль"
                      value={exportPasswordConfirm}
                      onChange={(e) => setExportPasswordConfirm(e.target.value)}
                      style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "6px 0", outline: "none" }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="modalActions" style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setShowExportModal(false)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  if (exportMode === "encrypted") {
                    if (!exportPassword.trim()) {
                      setExportModalError("Введите пароль для шифрования");
                      return;
                    }
                    if (exportPassword !== exportPasswordConfirm) {
                      setExportModalError("Пароли не совпадают");
                      return;
                    }
                  }
                  setShowExportModal(false);
                  await exportAllConfig(exportMode === "encrypted" ? exportPassword : undefined);
                }}
              >
                Экспортировать
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Decrypt Encrypted Import */}
      {decryptImportModal && (
        <div className="modalOverlay" style={{ zIndex: 12000 }}>
          <div className="modal" style={{ maxWidth: 420 }}>
            <div className="modalTitle">
              <b>Зашифрованная конфигурация</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Файл защищен паролем. Введите пароль для импорта.
              </span>
            </div>

            {decryptImportError && (
              <div style={{ color: "rgba(255,77,79,0.9)", fontSize: 12, margin: "6px 0" }}>
                {decryptImportError}
              </div>
            )}

            <div style={{ margin: "14px 0" }}>
              <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, padding: "0 8px" }}>
                <input
                  type={showDecryptPassword ? "text" : "password"}
                  placeholder="Пароль для расшифровки"
                  value={decryptImportPassword}
                  onChange={(e) => setDecryptImportPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleDecryptImportSubmit();
                  }}
                  autoFocus
                  style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "8px 0", outline: "none" }}
                />
                <button
                  type="button"
                  className="btn icon"
                  onClick={() => setShowDecryptPassword((v) => !v)}
                  style={{ background: "none", border: "none", cursor: "pointer", opacity: 0.7 }}
                >
                  {showDecryptPassword ? "👁️" : "👁️‍🗨️"}
                </button>
              </div>
            </div>

            <div className="modalActions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => setDecryptImportModal(null)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn"
                disabled={decryptImportLoading || !decryptImportPassword.trim()}
                onClick={async () => {
                  setDecryptImportLoading(true);
                  setDecryptImportError(null);
                  try {
                    const res = await window.api.transferDecryptExport({
                      envelope: decryptImportModal.envelope,
                      password: decryptImportPassword
                    });
                    if (!res.ok || !res.data) {
                      setDecryptImportError(res.error || "Неверный пароль для расшифровки");
                      return;
                    }
                    const out = await applyImportedSessionsPayload(res.data);
                    setDecryptImportModal(null);
                    setDecryptImportPassword("");
                    if (!out.ok) {
                      setToast("В расшифрованном файле нет сессий для импорта");
                    } else {
                      setToast(`Импорт успешно выполнен: ${out.count} хостов`);
                    }
                  } catch (e: any) {
                    setDecryptImportError(e?.message || "Ошибка расшифровки");
                  } finally {
                    setDecryptImportLoading(false);
                  }
                }}
              >
                {decryptImportLoading ? "Расшифровка..." : "Расшифровать и импортировать"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: KeepAlive / ServerAliveInterval Setting */}
      {serverAliveModalOpen && (
        <div className="modalOverlay" style={{ zIndex: 12000 }}>
          <div className="modal" style={{ maxWidth: 440 }}>
            <div className="modalTitle">
              <b>Таймаут сессии SSH (ServerAliveInterval)</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Интервал проверки активности SSH сессии для защиты от разрыва при простое
              </span>
            </div>

            <div style={{ margin: "14px 0" }}>
              <div className="field">
                <label>Интервал ServerAliveInterval (секунды):</label>
                <input
                  type="number"
                  min="5"
                  max="3600"
                  value={serverAliveDraftSec}
                  onChange={(e) => setServerAliveDraftSec(Math.max(5, parseInt(e.target.value, 10) || 60))}
                  style={{ width: "100%" }}
                />
              </div>
              <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                По умолчанию 60 сек. Клиент SSH будет отправлять KeepAlive пакеты каждые {serverAliveDraftSec}с, сессия не будет разрываться при простое.
              </div>
            </div>

            <div className="modalActions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => setServerAliveModalOpen(false)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setGlobalServerAliveInterval(serverAliveDraftSec);
                  localStorage.setItem("dmterm:serverAliveInterval", String(serverAliveDraftSec));
                  setServerAliveModalOpen(false);
                  setToast(`Таймаут KeepAlive установлен: ${serverAliveDraftSec} сек`);
                }}
              >
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Batch Assign Password */}
      {assignBatchPasswordModal && (
        <div className="modalOverlay" style={{ zIndex: 12000 }}>
          <div className="modal" style={{ maxWidth: 440 }}>
            <div className="modalTitle">
              <b>Назначить пароль на все хосты</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Ветка «{assignBatchPasswordModal.leafName}» ({assignBatchPasswordModal.count} хостов)
              </span>
            </div>

            <div style={{ margin: "14px 0" }}>
              <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, padding: "0 8px" }}>
                <input
                  type={showBatchPassword ? "text" : "password"}
                  placeholder="Введите пароль для всех хостов ветки"
                  value={batchPasswordVal}
                  onChange={(e) => setBatchPasswordVal(e.target.value)}
                  autoFocus
                  style={{ flex: 1, background: "transparent", border: "none", color: "inherit", padding: "8px 0", outline: "none" }}
                />
                <button
                  type="button"
                  className="btn icon"
                  onClick={() => setShowBatchPassword((v) => !v)}
                  style={{ background: "none", border: "none", cursor: "pointer", opacity: 0.7 }}
                >
                  {showBatchPassword ? "👁️" : "👁️‍🗨️"}
                </button>
              </div>
              <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                Пароль будет сохранен в защищенное хранилище (Vault) и назначен для авторизации на всех хостах данной группы.
              </div>
            </div>

            <div className="modalActions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => setAssignBatchPasswordModal(null)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn"
                disabled={!batchPasswordVal.trim()}
                onClick={async () => {
                  const m = assignBatchPasswordModal;
                  const targetList = sessionsInSubtree(sessions, m.pathKey);
                  const targetIds = new Set(targetList.map((s) => s.id));
                  const nextSessions = sessions.map((s) => {
                    if (targetIds.has(s.id)) {
                      return { ...s, authType: "password" as const, password: batchPasswordVal };
                    }
                    return s;
                  });
                  await persist(nextSessions, groups);
                  if (vaultUnlocked) {
                    for (const s of targetList) {
                      const uh = s.user ? `${s.user}@${s.host}` : s.host;
                      // eslint-disable-next-line no-await-in-loop
                      await window.api.vaultSetSessionSecrets({
                        sessionId: s.id,
                        targetUserHost: uh,
                        password: batchPasswordVal
                      });
                    }
                  }
                  setAssignBatchPasswordModal(null);
                  setBatchPasswordVal("");
                  setToast(`Пароль назначен для ${targetList.length} хостов ветки «${m.leafName}»`);
                }}
              >
                Применить пароль
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Batch Assign SSH Key */}
      {assignBatchKeyModal && (
        <div className="modalOverlay" style={{ zIndex: 12000 }}>
          <div className="modal" style={{ maxWidth: 440 }}>
            <div className="modalTitle">
              <b>Назначить SSH Key на все хосты</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Ветка «{assignBatchKeyModal.leafName}» ({assignBatchKeyModal.count} хостов)
              </span>
            </div>

            <div style={{ margin: "14px 0" }}>
              <div className="field">
                <label>Выберите SSH ключ из доступных:</label>
                <select
                  value={batchKeyVal}
                  onChange={(e) => setBatchKeyVal(e.target.value)}
                  style={{ width: "100%", padding: "8px" }}
                >
                  {identityCandidates.map((k) => (
                    <option key={k.path} value={k.path}>
                      {k.name} ({k.path})
                    </option>
                  ))}
                </select>
              </div>
              <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                Выбранный ключ будет установлен для авторизации на всех хостах данной группы.
              </div>
            </div>

            <div className="modalActions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => setAssignBatchKeyModal(null)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn"
                disabled={!batchKeyVal}
                onClick={async () => {
                  const m = assignBatchKeyModal;
                  const targetList = sessionsInSubtree(sessions, m.pathKey);
                  const targetIds = new Set(targetList.map((s) => s.id));
                  const nextSessions = sessions.map((s) => {
                    if (targetIds.has(s.id)) {
                      return { ...s, authType: "privateKey" as const, identityFile: batchKeyVal };
                    }
                    return s;
                  });
                  await persist(nextSessions, groups);
                  setAssignBatchKeyModal(null);
                  setBatchKeyVal("");
                  setToast(`SSH ключ назначен для ${targetList.length} хостов ветки «${m.leafName}»`);
                }}
              >
                Применить SSH ключ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Batch Assign User Profile (Identity) */}
      {assignBatchIdentityModal && (
        <div className="modalOverlay" style={{ zIndex: 12000 }}>
          <div className="modal" style={{ maxWidth: 440 }}>
            <div className="modalTitle">
              <b>Назначить профиль на все хосты</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Ветка «{assignBatchIdentityModal.leafName}» ({assignBatchIdentityModal.count} хостов)
              </span>
            </div>

            <div style={{ margin: "14px 0" }}>
              {savedIdentities.length === 0 ? (
                <div style={{ textAlign: "center", padding: "16px 0" }}>
                  <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
                    Нет сохранённых профилей пользователей (Identities).
                  </p>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setAssignBatchIdentityModal(null);
                      setKeychainIdentitiesOpen(true);
                    }}
                  >
                    + Создать профиль…
                  </button>
                </div>
              ) : (
                <>
                  <div className="field">
                    <label>Выберите профиль пользователя (Identity):</label>
                    <select
                      value={batchIdentityVal}
                      onChange={(e) => setBatchIdentityVal(e.target.value)}
                      style={{ width: "100%", padding: "8px" }}
                    >
                      {savedIdentities.map((idObj) => (
                        <option key={idObj.id} value={idObj.id}>
                          {idObj.name} ({idObj.username}){idObj.identityFile ? " · [SSH ключ]" : idObj.password ? " · [пароль]" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                    Выбранный профиль пользователя (логин, пароль или SSH-ключ) будет назначен всем хостам в данной ветке.
                  </div>
                </>
              )}
            </div>

            <div className="modalActions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => setAssignBatchIdentityModal(null)}
              >
                Отмена
              </button>
              {savedIdentities.length > 0 && (
                <button
                  type="button"
                  className="btn"
                  disabled={!batchIdentityVal}
                  onClick={async () => {
                    const m = assignBatchIdentityModal;
                    const idObj = savedIdentities.find((i) => i.id === batchIdentityVal);
                    if (!idObj) return;

                    const targetList = sessionsInSubtree(sessions, m.pathKey);
                    const targetIds = new Set(targetList.map((s) => s.id));
                    const nextSessions = sessions.map((s) => {
                      if (targetIds.has(s.id)) {
                        return {
                          ...s,
                          user: idObj.username || s.user,
                          password: idObj.password || s.password,
                          identityFile: idObj.identityFile || undefined,
                          authType: (idObj.identityFile ? "privateKey" : (idObj.password ? "password" : s.authType)) as "password" | "privateKey" | "agent"
                        };
                      }
                      return s;
                    });

                    await persist(nextSessions, groups);

                    if (window.api?.vaultSetSessionSecrets && idObj.password) {
                      for (const s of targetList) {
                        const user = idObj.username || s.user || "";
                        const uh = user ? `${user}@${s.host}` : s.host;
                        // eslint-disable-next-line no-await-in-loop
                        await window.api.vaultSetSessionSecrets({
                          sessionId: s.id,
                          targetUserHost: uh,
                          password: idObj.password
                        });
                      }
                    }

                    setAssignBatchIdentityModal(null);
                    setSpicePasteModalOpen(false);
                    setBatchIdentityVal("");
                    setToast(`Профиль «${idObj.name}» назначен для ${targetList.length} хостов ветки «${m.leafName}»`);
                  }}
                >
                  Применить профиль
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: SPICE / Proxmox Connection Helper */}
      {spicePasteModalOpen && (
        <div className="modalOverlay" style={{ zIndex: 12000 }}>
          <div className="modal" style={{ maxWidth: 580 }}>
            <div className="modalTitle">
              <b>🖥️ Подключение к SPICE (Proxmox / KVM)</b>
              <span className="muted" style={{ fontSize: 12 }}>
                Открытие файлов Virt-Viewer (*.vv), автопоиск в Загрузках или вставка текста конфигурации
              </span>
            </div>

            <div style={{ margin: "14px 0", display: "flex", flexDirection: "column", gap: 12 }}>
              {/* Recent SPICE files from Downloads */}
              {spiceRecentFiles.length > 0 && (
                <div style={{ background: "rgba(37, 99, 235, 0.08)", border: "1px solid rgba(37, 99, 235, 0.25)", borderRadius: 6, padding: "10px 12px" }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "#38bdf8", marginBottom: 6 }}>
                    ⚡ Обнаружены недавние файлы SPICE в Загрузках:
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 130, overflowY: "auto" }}>
                    {spiceRecentFiles.slice(0, 5).map((rf, idx) => (
                      <div key={idx} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, gap: 8 }}>
                        <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          <span style={{ fontWeight: 600 }}>{rf.title || rf.fileName}</span>
                          <span className="muted" style={{ fontSize: 11, marginLeft: 6 }}>({rf.fileName})</span>
                        </div>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "2px 10px", fontSize: 11, whiteSpace: "nowrap" }}
                          onClick={async () => {
                            setSpicePasteModalOpen(false);
                            await openSpiceFile(rf.filePath);
                          }}
                        >
                          ⚡ Открыть
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Paste Config Text */}
              <div className="field">
                <label style={{ fontWeight: 600, fontSize: 12 }}>
                  Вставьте текст конфигурации Virt-Viewer / Proxmox:
                </label>
                <textarea
                  value={spicePasteText}
                  onChange={(e) => setSpicePasteText(e.target.value)}
                  placeholder={"[virt-viewer]\ntitle=CT 999\nhost=pvespiceproxy:...\npassword=..."}
                  rows={6}
                  style={{
                    width: "100%",
                    fontFamily: "monospace",
                    fontSize: 11,
                    padding: 8,
                    borderRadius: 4,
                    boxSizing: "border-box",
                    resize: "vertical"
                  }}
                />
              </div>
            </div>

            <div className="modalActions" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <button
                type="button"
                className="btn secondary"
                onClick={async () => {
                  setSpicePasteModalOpen(false);
                  await openSpiceFile();
                }}
              >
                📂 Выбрать файл на диске…
              </button>

              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => {
                    setSpicePasteModalOpen(false);
                    setSpicePasteText("");
                  }}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!spicePasteText.trim()}
                  onClick={async () => {
                    await openSpiceContent(spicePasteText);
                  }}
                >
                  🚀 Подключиться
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <KeychainIdentitiesModal
        open={keychainIdentitiesOpen}
        onClose={() => {
          setKeychainIdentitiesOpen(false);
          refreshIdentities();
        }}
        identities={savedIdentities}
        identityCandidates={identityCandidates}
        onSaveIdentities={(items) => {
          setSavedIdentities(items);
          localStorage.setItem("dmterm:identities", JSON.stringify(items));
        }}
        setToast={setToast}
      />
      {/* subgroup modal removed */}
      {sessionMenu ? (
        <div
          ref={sessionMenuRef}
          className="contextMenuPopup"
          style={{
            position: "fixed",
            left: sessionMenu.x,
            top: sessionMenu.y,
            zIndex: 10002,
            minWidth: 160
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {multiMode || Object.keys(ctrlSelectedSessions).some(k => ctrlSelectedSessions[k]) ? (
            <>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSessionMenu(null);
                  const m_sids = Object.keys(multiSelectedSessions).filter(x => multiSelectedSessions[x]);
                  const c_sids = Object.keys(ctrlSelectedSessions).filter(x => ctrlSelectedSessions[x]);
                  const sids = m_sids.length > 0 ? m_sids : c_sids;
                  if (sids.length > 0) void openSelectedAsTabs(sids);
                  setCtrlSelectedSessions({});
                }}
              >
                {t("Открыть выделенные", "Open selected")}
              </button>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSessionMenu(null);
                  void openSelectedAsMux();
                }}
              >
                {t("Объединенный режим", "Combined mode")}
              </button>
            </>
          ) : (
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
              {t("Копировать", "Duplicate")}
            </button>
          )}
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
            {t("Настройки", "Settings")}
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
              setShowCommandsPanel(false);
              const targetS = sessions.find((s) => s.id === sid);
              openSftpTab(targetS);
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
            {t("Удалить", "Delete")}
          </button>
        </div>
      ) : null}
      {groupMenu ? (
        <div
          ref={groupMenuRef}
          className="contextMenuPopup"
          style={{
            position: "fixed",
            left: groupMenu.x,
            top: groupMenu.y,
            zIndex: 10003,
            width: 250,
            maxWidth: 260,
            boxSizing: "border-box"
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className="muted"
            style={{
              fontSize: 11,
              margin: "0 4px 8px",
              lineHeight: 1.35,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis"
            }}
            title={formatPathDisplay(groupMenu.pathKey)}
          >
            {t("Ветка", "Branch")}: {formatPathDisplay(groupMenu.pathKey)}
          </div>
          {multiMode && anyMultiSelected ? (
            <>
              <button
                className="btn"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setGroupMenu(null);
                  void openSelectedAsMux();
                }}
              >
                {t("Запустить Mux", "Launch Mux")} ({Object.values(multiSelectedSessions).filter(Boolean).length})
              </button>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setGroupMenu(null);
                  void openSelectedAsTabs();
                }}
              >
                {t("Открыть отдельными вкладками", "Open as separate tabs")}
              </button>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const gm = groupMenu;
                  setGroupMenu(null);
                  if (groupForest.some((n) => n.pathKey === gm.pathKey)) setMultiGroupSelected(gm.pathKey, true);
                  else setMultiBranchSelected(gm.pathKey, true);
                }}
              >
                {t("Выбрать всю ветку", "Select whole branch")}
              </button>
              <button
                className="btn secondary"
                style={{ width: "100%" }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setGroupMenu(null);
                  cancelMultiMode();
                }}
              >
                {t("Сбросить выбор", "Clear selection")}
              </button>
            </>
          ) : (
            <>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const gm = groupMenu;
                  setGroupMenu(null);
                  void openAllAtPath(gm.pathKey);
                }}
              >
                {t("Открыть", "Open")}
              </button>
              <button
                className="btn"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const gm = groupMenu;
                  setGroupMenu(null);
                  const branchSessions = sessionsInSubtree(sessions, gm.pathKey);
                  const sessionIds = branchSessions.map((s) => s.id);
                  startMultiMode();
                  setMultiSelectedBranches((m) => ({ ...m, [gm.pathKey]: true }));
                  setMultiSelectedGroups((m) => ({ ...m, [gm.pathKey]: true }));
                  setMultiSelectedSessions((m) => {
                    const next = { ...m };
                    for (const id of sessionIds) next[id] = true;
                    return next;
                  });
                }}
              >
                {t("Мульти режим", "Multi mode")}
              </button>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const gm = groupMenu;
                  setGroupMenu(null);
                  const leaf = gm.pathKey.split("|").pop()?.trim() || gm.pathKey;
                  const branchSessions = sessionsInSubtree(sessions, gm.pathKey);
                  setBatchPasswordVal("");
                  setShowBatchPassword(false);
                  setAssignBatchPasswordModal({
                    pathKey: gm.pathKey,
                    leafName: leaf,
                    count: branchSessions.length
                  });
                }}
              >
                {t("Назначить пароль на все хосты…", "Assign password to all hosts…")}
              </button>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const gm = groupMenu;
                  setGroupMenu(null);
                  const leaf = gm.pathKey.split("|").pop()?.trim() || gm.pathKey;
                  const branchSessions = sessionsInSubtree(sessions, gm.pathKey);
                  setBatchKeyVal(identityCandidates[0]?.path || "");
                  setAssignBatchKeyModal({
                    pathKey: gm.pathKey,
                    leafName: leaf,
                    count: branchSessions.length
                  });
                }}
              >
                {t("Назначить SSH Key на все хосты…", "Assign SSH key to all hosts…")}
              </button>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const gm = groupMenu;
                  setGroupMenu(null);
                  const leaf = gm.pathKey.split("|").pop()?.trim() || gm.pathKey;
                  const branchSessions = sessionsInSubtree(sessions, gm.pathKey);
                  setBatchIdentityVal(savedIdentities[0]?.id || "");
                  setAssignBatchIdentityModal({
                    pathKey: gm.pathKey,
                    leafName: leaf,
                    count: branchSessions.length
                  });
                }}
              >
                {t("Назначить профиль на все хосты…", "Assign identity to all hosts…")}
              </button>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const gm = groupMenu;
                  setGroupMenu(null);
                  const parts = gm.pathKey.split("|").map((x) => x.trim()).filter(Boolean);
                  const leaf = parts.pop() || gm.pathKey;
                  const parentPrefix = parts.join("|");
                  setRenameBranchInput(leaf);
                  setRenameBranchModal({
                    pathKey: gm.pathKey,
                    oldName: leaf,
                    parentPrefix
                  });
                }}
              >
                {t("Изменить имя ветки…", "Rename branch…")}
              </button>
              <div style={{ height: 1, background: "rgba(255,255,255,0.08)", margin: "6px 0" }} />
              <button
                className="btn danger"
                style={{ width: "100%" }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const gm = groupMenu;
                  setGroupMenu(null);
                  const leaf = gm.pathKey.split("|").pop()?.trim() || gm.pathKey;
                  const subSessions = sessionsInSubtree(sessions, gm.pathKey);
                  setDeleteBranchInput("");
                  setDeleteBranchModal({
                    pathKey: gm.pathKey,
                    branchLeafName: leaf,
                    count: subSessions.length
                  });
                }}
              >
                {t("Удалить ветку…", "Delete branch…")}
              </button>
            </>
          )}
        </div>
      ) : null}
      <div className={`sidebarWrapper ${sidebarHidden ? "hidden" : ""}`}>
        <aside className={`sidebar ${sidebarCollapsed ? "compact" : ""}`}>
        <div className="brand">
          <h1>DMTerm</h1>
          <div className="brandSearchWrap">
            <input
              type="text"
              className="brandSearchInput"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск..."
              title="Поиск по серверам, группам и рабочим пространствам"
            />
            {searchQuery ? (
              <button
                type="button"
                className="brandSearchClear"
                onClick={() => setSearchQuery("")}
                title="Очистить"
              >
                ✕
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
              onClick={(e) => {
                if ((e.target as HTMLElement).closest(".miniTmuxToggle, .compactMultiPick")) return;
                void openLocalTab();
              }}
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest(".miniTmuxToggle, .compactMultiPick")) return;
                void openLocalTab();
              }}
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
                      onClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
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
                      onClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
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
            <CompactSessionSidebarBlock {...sidebarTreeProps} />
          </div>
        ) : null}

        <div
          className="localConnectionCard localTerminalBlock"
          draggable
          onDragStart={(e) => {
            try {
              e.dataTransfer.setData("application/x-dmterm-session", "local");
              e.dataTransfer.setData("text/plain", "local");
            } catch {}
          }}
          onClick={() => void openLocalTab()}
          title={t("Клик: открыть локальный терминал · Перетащите в терминал для сплита", "Click: open local terminal · Drag into terminal to split")}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 16 }}>💻</span>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13, color: "var(--text)" }}>{t("Локальный терминал", "Local Terminal")}</div>
              <div className="muted" style={{ fontSize: 11 }}>Local shell {localTmuxUi ? "(tmux)" : ""}</div>
            </div>
          </div>
          <label
            className="muted"
            style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}
            onClick={(e) => e.stopPropagation()}
            title="Local tmux (dmterm_local)"
          >
            <input
              type="checkbox"
              checked={localTmuxUi}
              onChange={(e) => {
                const on = e.target.checked;
                localStorage.setItem("dmterm:ui:localTmux", on ? "1" : "0");
                setLocalTmuxUi(on);
                setToast(on ? t("Local tmux: вкл", "Local tmux: on") : t("Local tmux: выкл", "Local tmux: off"));
                window.setTimeout(() => setToast(""), 900);
              }}
            />
            tmux
          </label>
        </div>

        {vaultExists && !vaultUnlocked ? (
          <div className="card row" style={{ margin: "10px 8px", textAlign: "center", padding: "20px 14px", background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 8 }}>
            <div style={{ fontSize: 28, marginBottom: 8 }}>🔒</div>
            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4, color: "var(--text)" }}>{t("Хранилище заблокировано", "Vault Locked")}</div>
            <div className="muted" style={{ fontSize: 11, marginBottom: 14, lineHeight: 1.4 }}>
              {t("Хосты и настройки скрыты. Для доступа введите мастер-пароль.", "Hosts and settings are hidden. Enter master password to access.")}
            </div>
            <button
              className="btn"
              style={{ width: "100%" }}
              onClick={() => setVaultModal({ mode: "unlock" })}
            >
              {t("Ввести мастер-пароль", "Enter Master Password")}
            </button>
          </div>
        ) : (
          <>
            {multiMode ? (
              <div className="card row" style={{ margin: "0 8px 8px 8px" }}>
                <div style={{ fontSize: 12, display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span>{t("Мульти-режим:", "Multi-mode:")}</span>
                  <b>{Object.values(multiSelectedSessions).filter(Boolean).length} {t("выбрано", "selected")}</b>
                </div>
                <div className="row cols2">
                  <button
                    className="btn"
                    onClick={() => void openSelectedAsMux()}
                    disabled={!Object.values(multiSelectedSessions).some(Boolean)}
                  >
                    {t("Запустить Mux", "Launch Mux")}
                  </button>
                  <button
                    className="btn secondary"
                    onClick={() => cancelMultiMode()}
                  >
                    {t("Отмена (Esc)", "Cancel (Esc)")}
                  </button>
                </div>
              </div>
            ) : null}

            {transferMode ? (
              <div className="card row" style={{ margin: "0 8px 8px 8px" }}>
                <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
                  {t("Отметьте группы, ветки и хосты галочками.", "Check groups, branches, and hosts.")}
                </div>
                <div className="row cols2">
                  <button className="btn secondary" onClick={cancelTransferMode}>
                    {t("Отмена", "Cancel")}
                  </button>
                  <button className="btn" onClick={() => void doExportSelected()} disabled={!anyTransferSelected}>
                    {t("Выгрузить", "Export")}
                  </button>
                </div>
              </div>
            ) : null}

            <WorkspacesBlock
              workspaces={filteredWorkspaces}
              sessions={filteredSessions}
              activeTab={activeTab}
              openWorkspaceIds={tabs.map((t) => t.workspaceId).filter(Boolean) as string[]}
              onOpenWorkspace={handleOpenWorkspace}
              onCloseWorkspace={handleCloseWorkspace}
              onSaveWorkspace={handleSaveWorkspace}
              onDeleteWorkspace={handleDeleteWorkspace}
              onReorderWorkspaces={handleReorderWorkspaces}
            />

            <div
              className={`card row hostGroupsCard ${hostGroupsCollapsed && !searchQuery.trim() ? "collapsed" : ""}`}
              style={{
                margin: "0 8px 8px 8px",
                padding: "8px 10px",
                minWidth: 0,
                maxWidth: "calc(100% - 16px)",
                width: "calc(100% - 16px)",
                boxSizing: "border-box"
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  cursor: "pointer",
                  userSelect: "none",
                  gap: 8,
                  minWidth: 0,
                  width: "100%"
                }}
                onClick={() => setHostGroupsCollapsed((v) => !v)}
              >
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0, flex: "1 1 auto", overflow: "hidden" }}>
                  <span className="icon" style={{ fontSize: 11, flexShrink: 0 }}>
                    {hostGroupsCollapsed && !searchQuery.trim() ? "▸" : "▾"}
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    🖥️ {t("Группы Хостов", "Host Groups")}
                  </span>
                  <span className="miniBadge" style={{ fontSize: 10, padding: "1px 6px", flexShrink: 0 }}>
                    {groupForest.length}
                  </span>
                </div>
              </div>
              {(!hostGroupsCollapsed || searchQuery.trim()) && (
                <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", marginTop: 6 }}>
                  <FullSessionSidebarTree {...sidebarTreeProps} />
                </div>
              )}
            </div>

            <div className={`card row newHostCard ${showNewSession ? "expanded" : ""}`}>
              <button
                className="iconBtn"
                onClick={() => setShowNewSession((v) => !v)}
                title={showNewSession ? t("Свернуть «Новый хост»", "Collapse 'New Host'") : t("Развернуть «Новый хост»", "Expand 'New Host'")}
                aria-label={showNewSession ? t("Свернуть «Новый хост»", "Collapse 'New Host'") : t("Развернуть «Новый хост»", "Expand 'New Host'")}
                style={{ justifyContent: "space-between", width: "100%", flexShrink: 0 }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <span className="icon">{showNewSession ? "▾" : "▴"}</span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {t("Новый хост", "New Host")}
                  </span>
                </span>
              </button>

              {showNewSession ? (
                <div className="row newHostScrollBody">
                  {sessions.some((s) => s.isTemplate) && (
                    <div className="field">
                      <label>{t("По шаблону (опционально)", "From template (optional)")}</label>
                      <select onChange={(e) => {
                        if (!e.target.value) return;
                        const tmpl = sessions.find((s) => s.id === e.target.value);
                        if (tmpl) {
                          setDraft((d) => ({ ...d, ...tmpl, id: d.id, name: d.name || "", isTemplate: false }));
                        }
                      }}>
                        <option value="">{t("-- Выбрать шаблон --", "-- Select template --")}</option>
                        {sessions.filter((s) => s.isTemplate).map((tmpl) => (
                          <option key={tmpl.id} value={tmpl.id}>{tmpl.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="field">
                    <label>{t("Название", "Name")}</label>
                    <input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder={t("Имя сервера", "Server name")} />
                  </div>
                  <div className="field">
                    <label>{t("Группа", "Group")}</label>
                    <input
                      list="groups-list"
                      value={draft.group ?? ""}
                      onChange={(e) => setDraft((d) => ({ ...d, group: e.target.value }))}
                      placeholder="PROXMOX | DEV | DB"
                      title={t("Вложенные папки: разделитель « | » (пробел—черта—пробел)", "Nested folders: separator ' | ' (space-pipe-space)")}
                    />
                    <div className="muted" style={{ fontSize: 11, marginTop: 6, lineHeight: 1.35 }}>
                      {t("Несколько уровней в одном поле через", "Multiple levels separated by")} <b> | </b>, {t("например", "e.g.")} <b>PROXMOX | DEV | NFS</b>
                    </div>
                    <datalist id="groups-list">
                      {groups.map((x) => (
                        <option key={x} value={x} />
                      ))}
                    </datalist>
                  </div>
                  <div className="field">
                    <label>{t("Протокол", "Protocol")}</label>
                    <select
                      value={draft.kind || "ssh"}
                      onChange={(e) => {
                        const k = e.target.value;
                        setDraft((d) => ({
                          ...d,
                          kind: k,
                          port: k === "vnc"
                            ? (d.port === 22 || !d.port ? 5900 : d.port)
                            : k === "spice"
                            ? (d.port === 22 || !d.port ? 5901 : d.port)
                            : k === "rdp"
                            ? (d.port === 22 || !d.port ? 3389 : d.port)
                            : (d.port === 5900 || d.port === 5901 || d.port === 3389 ? 22 : d.port)
                        }));
                      }}
                    >
                      <option value="ssh">SSH (Терминал, порт 22)</option>
                      <option value="vnc">VNC (Удалённый стол, порт 5900)</option>
                      <option value="spice">SPICE (Proxmox / KVM, порт 5901)</option>
                      <option value="rdp">RDP (Windows / Remote Desktop, порт 3389)</option>
                    </select>
                  </div>
                  <div className="row cols2">
                    <div className="field">
                      <label>Host</label>
                      <input value={draft.host} onChange={(e) => setDraft((d) => ({ ...d, host: e.target.value }))} placeholder="192.168.1.10" />
                    </div>
                    <div className="field">
                      <label>Port</label>
                      <input
                        value={draft.port ?? (draft.kind === "vnc" ? 5900 : draft.kind === "spice" ? 5901 : draft.kind === "rdp" ? 3389 : 22)}
                        onChange={(e) => setDraft((d) => ({ ...d, port: Number(e.target.value) || (draft.kind === "vnc" ? 5900 : draft.kind === "spice" ? 5901 : draft.kind === "rdp" ? 3389 : 22) }))}
                      />
                    </div>
                  </div>
                  {draft.kind === "rdp" ? (
                    <div style={{ marginTop: 6 }}>
                      <div className="field" style={{ marginBottom: 6 }}>
                        <label>{t("Профиль (Identity)", "Profile (Identity)")}</label>
                        <select
                          value=""
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) return;
                            if (val === "__new__") {
                              setKeychainIdentitiesOpen(true);
                              return;
                            }
                            const idObj = savedIdentities.find((i) => i.id === val);
                            if (idObj) {
                              setDraft((d) => ({
                                ...d,
                                user: idObj.username,
                                password: idObj.password || d.password,
                              }));
                              setToast(t(`Применен профиль «${idObj.name}»`, `Applied profile '${idObj.name}'`));
                            }
                          }}
                        >
                          <option value="">{t("-- Выбрать сохраненный профиль --", "-- Select saved profile --")}</option>
                          {savedIdentities.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({i.username})
                            </option>
                          ))}
                          <option value="__new__">{t("+ Создать новый профиль…", "+ Create new profile…")}</option>
                        </select>
                      </div>
                      <div className="row cols2">
                        <div className="field">
                          <label>{t("Пользователь (Username)", "Username")}</label>
                          <input
                            value={draft.user ?? ""}
                            onChange={(e) => setDraft((d) => ({ ...d, user: e.target.value }))}
                            placeholder="Administrator"
                          />
                        </div>
                        <div className="field">
                          <label>{t("Домен (Domain)", "Domain")}</label>
                          <input
                            value={(draft as any).domain ?? ""}
                            onChange={(e) => setDraft((d) => ({ ...d, domain: e.target.value } as any))}
                            placeholder="WORKGROUP / CORP"
                          />
                        </div>
                      </div>
                      <div className="field" style={{ marginTop: 6 }}>
                        <label>{t("Пароль RDP", "RDP Password")}</label>
                        <input
                          type="password"
                          value={draft.password ?? ""}
                          onChange={(e) => setDraft((d) => ({ ...d, password: e.target.value }))}
                          placeholder={t("Пароль пользователя Windows", "Windows user password")}
                        />
                      </div>
                      <div className="field" style={{ marginTop: 6 }}>
                        <label>{t("Режим RDP-клиента", "RDP Client Mode")}</label>
                        <select
                          value={(draft as any).rdpClientMode || "auto"}
                          onChange={(e) => setDraft((d) => ({ ...d, rdpClientMode: e.target.value } as any))}
                          style={{ width: "100%", padding: "5px 8px", background: "var(--bg-input, #1e1e1e)", color: "var(--fg, #ccc)", border: "1px solid var(--border, #444)", borderRadius: 4 }}
                        >
                          <option value="auto">{t("Авто (встроенная вкладка)", "Auto (embedded tab)")}</option>
                          <option value="native">{t("Нативный внешний клиент (FreeRDP / mstsc)", "Native external client (FreeRDP / mstsc)")}</option>
                          <option value="embedded">{t("Всегда встроенный во вкладку (WASM)", "Always embedded in tab (WASM)")}</option>
                        </select>
                      </div>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, fontSize: 12, cursor: "pointer", userSelect: "none" }}>
                        <input
                          type="checkbox"
                          checked={Boolean(draft.rdpAutoTypePassword)}
                          onChange={(e) => setDraft((d) => ({ ...d, rdpAutoTypePassword: e.target.checked }))}
                          style={{ width: "auto" }}
                        />
                        <span>{t("Авто-ввод пароля (для xrdp / Linux)", "Auto-type password (for xrdp / Linux)")}</span>
                      </label>
                      <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-end" }}>
                        <button className="btn" onClick={addSession}>
                          {t("Добавить", "Add")}
                        </button>
                      </div>
                    </div>
                  ) : draft.kind === "vnc" || draft.kind === "spice" ? (
                    <div className="field" style={{ marginTop: 6 }}>
                      <label>{draft.kind === "spice" ? t("Пароль / Ticket SPICE", "SPICE Password / Ticket") : t("Пароль VNC", "VNC Password")}</label>
                      <input
                        type="password"
                        value={draft.password ?? ""}
                        onChange={(e) => setDraft((d) => ({ ...d, password: e.target.value }))}
                        placeholder={t("Пароль (если требуется)", "Password (if required)")}
                      />
                      <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-end" }}>
                        <button className="btn" onClick={addSession}>
                          {t("Добавить", "Add")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="field" style={{ marginBottom: 6 }}>
                        <label>{t("Профиль (Identity)", "Profile (Identity)")}</label>
                        <select
                          value=""
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) return;
                            if (val === "__new__") {
                              setKeychainIdentitiesOpen(true);
                              return;
                            }
                            const idObj = savedIdentities.find((i) => i.id === val);
                            if (idObj) {
                              setDraft((d) => ({
                                ...d,
                                user: idObj.username,
                                password: idObj.password || d.password,
                                identityFile: idObj.identityFile || undefined,
                                authType: idObj.identityFile ? "privateKey" : "password"
                              }));
                              setToast(t(`Применен профиль «${idObj.name}»`, `Applied profile '${idObj.name}'`));
                            }
                          }}
                        >
                          <option value="">{t("-- Выбрать сохраненный профиль --", "-- Select saved profile --")}</option>
                          {savedIdentities.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({i.username})
                            </option>
                          ))}
                          <option value="__new__">{t("+ Создать новый профиль…", "+ Create new profile…")}</option>
                        </select>
                      </div>
                      <div className="field">
                        <label>User</label>
                        <input
                          list="dmterm-identities-list"
                          value={draft.user ?? ""}
                          onChange={(e) => setDraft((d) => ({ ...d, user: e.target.value }))}
                          placeholder="root"
                        />
                        <datalist id="dmterm-identities-list">
                          {savedIdentities.map((u) => (
                            <option key={u.id} value={u.username} />
                          ))}
                        </datalist>
                      </div>
                      <div className="field">
                        <label>{t("SSH ключ", "SSH Key")}</label>
                        <select
                          value={draft.identityFile || ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val) {
                              setDraft((d) => ({ ...d, identityFile: val, authType: "privateKey" }));
                            } else {
                              setDraft((d) => ({ ...d, identityFile: undefined, authType: "password" }));
                            }
                          }}
                        >
                          <option value="">{t("-- Без ключа (пароль) --", "-- No key (password) --")}</option>
                          {identityCandidates.map((k) => (
                            <option key={k.path} value={k.path}>
                              {k.name} ({k.path})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>SSH password (target)</label>
                        <input
                          type="password"
                          value={draft.password ?? ""}
                          onChange={(e) => setDraft((d) => ({ ...d, password: e.target.value }))}
                          placeholder={t("пароль для подключения", "password for connection")}
                        />
                        <div className="muted" style={{ fontSize: 12 }}>
                          {draft.user && draft.host ? `${draft.user}@${draft.host}` : t("Укажите User и Host", "Specify User and Host")}
                        </div>
                      </div>
                      <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-end" }}>
                        <button className="btn" onClick={addSession}>
                          {t("Добавить", "Add")}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : null}
            </div>
          </>
        )}
      </aside>
      <button 
        className={`sidebarToggleStrip ${sidebarHidden ? "hidden" : ""}`}
        onClick={() => setSidebarHidden(v => !v)}
        title={sidebarHidden ? t("Показать сайдбар", "Show sidebar") : t("Скрыть сайдбар", "Hide sidebar")}
      >
        <div className="sidebarToggleStripLabel">
          <span style={{ fontSize: 14 }}>{sidebarHidden ? "▸" : "◂"}</span> {t("Серверы", "Servers")}
        </div>
      </button>
      </div>

      <main className="main">
        <div className="tabsContainer">
          {(tabScrollState.canLeft || tabScrollState.canRight) && (
            <button
              type="button"
              className="tabsScrollBtn"
              disabled={!tabScrollState.canLeft}
              onClick={() => scrollTabsBy(-260)}
              title={t("Прокрутить вкладки влево", "Scroll tabs left")}
              aria-label={t("Прокрутить вкладки влево", "Scroll tabs left")}
            >
              ◂
            </button>
          )}
          <div
            ref={tabsScrollRef}
            className={`tabs ${dragTabId ? "dragging" : ""}`}
            onScroll={updateTabScrollButtons}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
            }}
            onDrop={async (e) => {
              if ((e.target as HTMLElement).closest(".tab")) return;
              e.preventDefault();
              const raw = dragTabId || e.dataTransfer.getData(DMTERM_SESSION_DRAG_MIME) || e.dataTransfer.getData("text/plain");
              if (!raw) return;
              let sid = raw.trim();
              try {
                const p = JSON.parse(sid);
                if (Array.isArray(p) && p.length > 0) sid = String(p[0]);
                else if (typeof p === "string") sid = p;
              } catch {}
              const s = sessions.find((x) => x.id === sid);
              if (s) {
                setActiveSessionId(s.id);
                await openSshTabForSession(s);
              } else if (sid === "local") {
                await openLocalTab();
              }
            }}>
            {tabs.length === 0 ? (
              <div className="muted" style={{ padding: "8px 10px" }}>
                {t("Откройте SSH вкладку слева", "Open an SSH tab on the left")}
              </div>
            ) : null}
            {tabs.map((tabItem) => (
              <div
                key={tabItem.id}
                className={`tab ${tabItem.id === activeTabId ? "active" : ""} ${
                  dragOver?.targetId === tabItem.id && (dragOver.intent === "split" || dragOver.intent === "merge") ? "dropSplit" : ""
                } ${dragOver?.targetId === tabItem.id && dragOver.intent === "before" ? "dropBefore" : ""} ${
                  dragOver?.targetId === tabItem.id && dragOver.intent === "after" ? "dropAfter" : ""
                }`}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    setSelectedTabIds((m) => ({ ...m, [tabItem.id]: !m[tabItem.id] }));
                    return;
                  }
                  setSelectedTabIds({});
                  setActiveTabId(tabItem.id);
                }}
                onMouseDown={(e) => {
                  // Middle click closes tab (browser-like). Prevents autoscroll.
                  if (e.button === 1) {
                    e.preventDefault();
                    if (e.ctrlKey) void forceCloseTab(tabItem.id); else void closeTab(tabItem.id);
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    if (e.ctrlKey) void forceCloseTab(tabItem.id); else void closeTab(tabItem.id);
                  }
                }}
                draggable
                onDragStart={(e) => onTabDragStart(e, tabItem.id)}
                onDragEnd={onTabDragEnd}
                onDragOver={(e) => onTabDragOver(e, tabItem.id)}
                onDrop={(e) => onTabDrop(e, tabItem.id)}
              >
                <TabTitleLabel tab={tabItem} />
                {(tabItem.panes || []).length > 1 ? (() => {
                  const info = getTabLayoutInfo(tabItem);
                  return (
                    <>
                      <button
                        type="button"
                        className="tabSplitDirectionToggle"
                        title={info.label}
                        onClick={(e) => {
                          e.stopPropagation();
                          cycleTabLayout(tabItem.id);
                        }}
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "inherit",
                          opacity: 0.65,
                          padding: "0 3px",
                          cursor: "pointer",
                          fontSize: 12,
                          display: "inline-flex",
                          alignItems: "center"
                        }}
                      >
                        {info.icon}
                      </button>
                      <button
                        type="button"
                        className="tabReconnectAllBtn"
                        title={t("Переподключить группу хостов", "Reconnect all hosts in this group")}
                        onClick={(e) => {
                          e.stopPropagation();
                          void reconnectTab(tabItem.id);
                        }}
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "inherit",
                          opacity: 0.65,
                          padding: "0 3px",
                          cursor: "pointer",
                          fontSize: 11,
                          display: "inline-flex",
                          alignItems: "center"
                        }}
                      >
                        🔄
                      </button>
                    </>
                  );
                })() : null}
                <span
                  className="x"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (e.ctrlKey) void forceCloseTab(tabItem.id); else void closeTab(tabItem.id);
                  }}
                  title="Закрыть"
                >
                  ×
                </span>
              </div>
            ))}
          </div>
          {(tabScrollState.canLeft || tabScrollState.canRight) && (
            <button
              type="button"
              className="tabsScrollBtn"
              disabled={!tabScrollState.canRight}
              onClick={() => scrollTabsBy(260)}
              title={t("Прокрутить вкладки вправо", "Scroll tabs right")}
              aria-label={t("Прокрутить вкладки вправо", "Scroll tabs right")}
            >
              ▸
            </button>
          )}
          {activeTabId && (
            <div className="tabBarActions">
              {(activeTab?.panes?.length || 0) > 1 && (
                <>
                  <button
                    type="button"
                    className={`tabActionBtn ${isTabFocusMode ? "active" : ""}`}
                    onClick={toggleFocusMode}
                    title={isTabFocusMode ? "Восстановить разделение экранов (Ctrl+Alt+M)" : "Развернуть активный терминал на весь экран (Ctrl+Alt+M)"}
                  >
                    <span>{isTabFocusMode ? "◫" : "⤢"}</span>
                    <span>{isTabFocusMode ? "Разделить" : "Фокус"}</span>
                    <span className="tabActionKbd">Ctrl Alt M</span>
                  </button>
                  {isTabFocusMode && (() => {
                    const activePanes = activeTab?.panes || [];
                    const curPtyId = focusedPaneId || splitFocusedPtyId || activePanes[0]?.ptyId;
                    const curIndex = Math.max(0, activePanes.findIndex((p) => p.ptyId === curPtyId));
                    const curPane = activePanes[curIndex];
                    const total = activePanes.length;
                    return (
                      <div className="tabFocusNavGroup">
                        <button
                          type="button"
                          className="btn icon"
                          style={{ padding: "0 4px", fontSize: 10, lineHeight: "18px", height: 18 }}
                          title="Предыдущий экран"
                          onClick={() => {
                            const prevIdx = (curIndex - 1 + total) % total;
                            setFocusedPaneId(activePanes[prevIdx].ptyId);
                            activateSplitPane(activePanes[prevIdx].ptyId);
                          }}
                        >
                          ◀
                        </button>
                        <span
                          style={{ fontSize: 11, fontWeight: 500, padding: "0 4px", maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                          title={curPane?.title || "Сессия"}
                        >
                          {curPane?.title || "Сессия"} ({curIndex + 1}/{total})
                        </span>
                        <button
                          type="button"
                          className="btn icon"
                          style={{ padding: "0 4px", fontSize: 10, lineHeight: "18px", height: 18 }}
                          title="Следующий экран"
                          onClick={() => {
                            const nextIdx = (curIndex + 1) % total;
                            setFocusedPaneId(activePanes[nextIdx].ptyId);
                            activateSplitPane(activePanes[nextIdx].ptyId);
                          }}
                        >
                          ▶
                        </button>
                      </div>
                    );
                  })()}
                </>
              )}
              {(activeTab?.panes?.length ?? 0) > 1 && (
                <button
                  type="button"
                  className={`tabActionBtn ${isTabBroadcast ? "broadcastActive" : ""}`}
                  onClick={toggleBroadcast}
                  title={
                    isTabBroadcast
                      ? "Синхронный ввод (Broadcast input) включен во все терминалы вкладки (Ctrl+Alt+B)"
                      : "Включить Broadcast input во все терминалы вкладки (Ctrl+Alt+B)"
                  }
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: "middle" }}>
                    <path d="M4 12h7" />
                    <path d="M11 12l6-6" />
                    <path d="M11 12l6 6" />
                    <circle cx="19" cy="6" r="2.5" fill="currentColor" />
                    <circle cx="19" cy="18" r="2.5" fill="currentColor" />
                    <circle cx="3" cy="12" r="2" fill="currentColor" />
                  </svg>
                  <span>{isTabBroadcast ? "Broadcast: ВКЛ" : "Broadcast"}</span>
                  <span className="tabActionKbd">Ctrl Alt B</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className={`workspace ${showCommandsPanel ? "" : "oneCol"}`}>
          <div className="terminalWrap" ref={terminalWrapRef}>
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

              const focusId = (() => {
                const r = splitFocusedPtyIdRef.current;
                if (r && activeIds.includes(r)) return r;
                if (splitFocusedPtyId && activeIds.includes(splitFocusedPtyId)) return splitFocusedPtyId;
                return activeIds[0];
              })();

              const handles: Array<{
                path: string;
                direction: "horizontal" | "vertical";
                left: number;
                top: number;
                width: number;
                height: number;
                containerLeft: number;
                containerWidth: number;
                containerTop: number;
                containerHeight: number;
              }> = [];

              const renderTree = (
                node: Tab["layoutTree"],
                left: number,
                width: number,
                top: number,
                height: number,
                path: string = ""
              ) => {
                if (!node) return;
                if (node.type === "pane") {
                  const writeTargets = resolvePaneWriteTargets(active, node.ptyId, focusedPaneId);
                  setSlot(node.ptyId, left, width, top, height, writeTargets, node.ptyId === focusId);
                } else if (node.type === "split") {
                  const ratio = typeof node.ratio === "number" && !isNaN(node.ratio) ? node.ratio : 0.5;
                  if (node.direction === "horizontal") {
                    const leftWidth = width * ratio;
                    const rightWidth = width * (1 - ratio);
                    const splitPos = left + leftWidth;
                    renderTree(node.a, left, leftWidth, top, height, path + "a");
                    renderTree(node.b, splitPos, rightWidth, top, height, path + "b");
                    handles.push({
                      path,
                      direction: "horizontal",
                      left: splitPos,
                      top,
                      width: 0,
                      height,
                      containerLeft: left,
                      containerWidth: width,
                      containerTop: top,
                      containerHeight: height
                    });
                  } else {
                    const topHeight = height * ratio;
                    const botHeight = height * (1 - ratio);
                    const splitPos = top + topHeight;
                    renderTree(node.a, left, width, top, topHeight, path + "a");
                    renderTree(node.b, left, width, splitPos, botHeight, path + "b");
                    handles.push({
                      path,
                      direction: "vertical",
                      left,
                      top: splitPos,
                      width,
                      height: 0,
                      containerLeft: left,
                      containerWidth: width,
                      containerTop: top,
                      containerHeight: height
                    });
                  }
                }
              };

              if (isTabFocusMode && focusedPaneId) {
                setSlot(
                  focusedPaneId,
                  0,
                  100,
                  0,
                  100,
                  resolvePaneWriteTargets(active, focusedPaneId, focusedPaneId),
                  true
                );
              } else if (active?.layoutTree && activeIds.length > 0) {
                renderTree(active.layoutTree, 0, 100, 0, 100);
              } else if (activeIds.length > 1) {
                const flat = getFlatTree(activePanes);
                renderTree(flat, 0, 100, 0, 100);
              } else if (activeIds.length === 1) {
                setSlot(activeIds[0], 0, 100, 0, 100, [activeIds[0]], true);
              }

              return (
                <>
                  {uniq.map((p) => {
                    const slot = visibleSlots[p.ptyId];
                    const visible = !!slot;
                    const left = slot?.left ?? "0%";
                    const width = slot?.width ?? "100%";
                    const top = slot?.top ?? "0%";
                    const height = slot?.height ?? "0%";
                    const muxDiv = visible && layout === "mux" && slot?.muxDividerBottom && !isTabFocusMode && !showSftp;
                    const cls = `terminalSlot ${visible ? "" : "hidden"} ${slot?.active ? "activeSlot" : ""}`;
                    const isDragTarget = paneDragOver?.ptyId === p.ptyId;
                    
                    return (
                      <div 
                        key={`pty:${p.ptyId}`} 
                        className={cls} 
                        style={{ left, width, top, height }}
                        onDragOver={(e) => onPaneDragOver(e, p.ptyId)}
                        onDragLeave={() => setPaneDragOver(null)}
                        onDrop={(e) => onPaneDrop(e, p.ptyId)}
                      >
                        {isDragTarget && paneDragOver?.side && (
                          <div style={{
                            position: "absolute", zIndex: 11000,
                            pointerEvents: "none",
                            background: "rgba(0, 150, 255, 0.2)",
                            border: "2px solid rgba(0, 150, 255, 0.8)",
                            left: paneDragOver.side === "right" ? "50%" : 0,
                            top: paneDragOver.side === "bottom" ? "50%" : 0,
                            width: (paneDragOver.side === "left" || paneDragOver.side === "right") ? "50%" : "100%",
                            height: (paneDragOver.side === "top" || paneDragOver.side === "bottom") ? "50%" : "100%",
                          }} />
                        )}
                        {p.kind === "rdp" ? (
                          <RdpTab
                            paneId={p.ptyId}
                            sessionId={p.sessionId || p.session?.id}
                            session={p.session || sessions.find((s) => s.id === p.sessionId)}
                            filePath={p.rdpFilePath}
                            config={p.rdpConfig || {
                              fullAddress: `${p.session?.host || "127.0.0.1"}:${p.session?.port || 3389}`,
                              username: p.session?.user,
                              domain: (p.session as any)?.domain,
                              password: p.session?.password,
                              title: p.title
                            }}
                            launchedNative={p.rdpLaunchedNative}
                            nativeCommand={p.rdpNativeCommand}
                            nativeError={p.rdpNativeError}
                            active={slot?.active ?? false}
                            visible={visible}
                            appTheme={appTheme}
                            onClosePane={(activeTab?.panes?.length || 0) > 1 ? () => closePane(activeTabId!, p.ptyId) : undefined}
                            onCloseGroup={() => forceCloseTab(activeTabId!)}
                            onSaveToSessions={(s) => {
                              if (p.sessionId) {
                                setSessions((prev) =>
                                  prev.map((item) =>
                                    item.id === p.sessionId
                                      ? {
                                          ...item,
                                          name: s.name || item.name,
                                          host: s.host || item.host,
                                          port: s.port || item.port,
                                          user: s.user || item.user,
                                          domain: (s as any).domain || (item as any).domain,
                                          password: s.password || item.password,
                                        }
                                      : item
                                  )
                                );
                                if (s.password && (window as any).api?.vaultSetSessionSecrets) {
                                  const uh = s.user && s.host ? `rdp:${s.user}@${s.host}`.trim() : "";
                                  void (window as any).api.vaultSetSessionSecrets({
                                    sessionId: p.sessionId,
                                    targetUserHost: uh || undefined,
                                    password: s.password,
                                  });
                                }
                                setToast(t("Пароль и параметры хоста обновлены", "Host secrets and settings updated"));
                              } else {
                                const newSessionId = newId();
                                const newS: Session = {
                                  id: newSessionId,
                                  name: s.name || "RDP Desktop",
                                  host: s.host || "127.0.0.1",
                                  port: s.port || 3389,
                                  kind: "rdp",
                                  user: s.user || "",
                                  domain: (s as any).domain || "",
                                  group: s.group || "RDP",
                                  password: s.password,
                                };
                                setSessions((prev) => [newS, ...prev]);
                                void persist([newS, ...sessions]);
                                if (s.password && (window as any).api?.vaultSetSessionSecrets) {
                                  const uh = s.user && s.host ? `rdp:${s.user}@${s.host}`.trim() : "";
                                  void (window as any).api.vaultSetSessionSecrets({
                                    sessionId: newSessionId,
                                    targetUserHost: uh || undefined,
                                    password: s.password,
                                  });
                                }
                                setToast(t("Сервер сохранён в список хостов", "Server saved to host list"));
                              }
                            }}
                          />
                        ) : p.kind === "spice" ? (
                          <SpiceTab
                            paneId={p.ptyId}
                            filePath={p.spiceFilePath}
                            config={p.spiceConfig || { type: "spice", host: p.session?.host || "127.0.0.1", port: p.session?.port, title: p.title }}
                            launchedNative={p.spiceLaunchedNative}
                            nativeCommand={p.spiceNativeCommand}
                            nativeError={p.spiceNativeError}
                            active={slot?.active ?? false}
                            visible={visible}
                            appTheme={appTheme}
                            onClosePane={(activeTab?.panes?.length || 0) > 1 ? () => closePane(activeTabId!, p.ptyId) : undefined}
                            onCloseGroup={() => forceCloseTab(activeTabId!)}
                            onSaveToSessions={(s) => {
                              const newS: Session = {
                                id: newId(),
                                name: s.name || "SPICE VM",
                                host: s.host || "127.0.0.1",
                                port: s.port || 5900,
                                kind: "spice",
                                group: s.group || "SPICE",
                                password: s.password
                              };
                              setSessions((prev) => [newS, ...prev]);
                              void persist([newS, ...sessions]);
                              setToast(t("Сервер сохранён в список хостов", "Server saved to host list"));
                            }}
                          />
                        ) : p.kind === "vnc" ? (
                          <VncTab
                            session={p.session || sessions.find((s) => s.id === p.sessionId) || ({ host: p.title, name: p.title } as any)}
                            active={slot?.active ?? false}
                            visible={visible}
                            appTheme={appTheme}
                            onClosePane={(activeTab?.panes?.length || 0) > 1 ? () => closePane(activeTabId!, p.ptyId) : undefined}
                            onCloseGroup={() => forceCloseTab(activeTabId!)}
                          />
                        ) : p.kind === "sftp" ? (
                          <SftpPanel
                            session={p.session || sessions.find((s) => s.id === p.sessionId) || activeSession}
                            sessions={sessions}
                            open={true}
                            isTabMode={true}
                            onClose={() => closePane(activeTabId!, p.ptyId)}
                          />
                        ) : (
                          <TerminalTab
                            ptyId={p.ptyId}
                            appTheme={appTheme}
                            exited={p.exited}
                            onReconnect={p.sessionId ? () => void reconnectSshPane(activeTabId!, p.ptyId) : undefined}
                            ignoreBroadcast={p.ignoreBroadcast}
                            onToggleIgnoreBroadcast={() => {
                               setTabs(tabs => tabs.map(t => t.id !== activeTabId ? t : {
                                  ...t, panes: t.panes.map(pp => pp.ptyId !== p.ptyId ? pp : { ...pp, ignoreBroadcast: !pp.ignoreBroadcast })
                               }));
                            }}
                            writeTargets={slot?.writeTargets ?? [p.ptyId]}
                            active={slot?.active ?? false}
                            visible={visible}
                            focusRequestNonce={terminalFocusNonce}
                            onActivated={() => activateSplitPane(p.ptyId)}
                            onClosePane={(activeTab?.panes?.length || 0) > 1 ? () => closePane(activeTabId!, p.ptyId) : undefined}
                            onCloseGroup={() => forceCloseTab(activeTabId!)}
                            onDropSession={(sessionId, side, insertBefore) => void splitActiveTabWithSession(sessionId, side, p.ptyId, undefined, insertBefore)}
                          />
                        )}
                        {muxDiv ? <div className="muxPaneDividerLine" aria-hidden /> : null}
                      </div>
                    );
                  })}
                  {!isTabFocusMode && !showSftp && handles.map((h) => {
                    const isH = h.direction === "horizontal";
                    return (
                      <div
                        key={`handle:${h.path}`}
                        className={`splitResizeHandle ${h.direction}`}
                        style={
                          isH
                            ? { left: `${h.left}%`, top: `${h.top}%`, height: `${h.height}%` }
                            : { left: `${h.left}%`, top: `${h.top}%`, width: `${h.width}%` }
                        }
                        onMouseDown={(e) => onResizeHandleMouseDown(e, h)}
                      />
                    );
                  })}
                </>
              );
            })()}
          </div>

        </div>
                {activeSession ? (
          <SessionSettings 
            isExpanded={showSessionSettings}
            onToggle={() => setShowSessionSettings(v => !v)}
            activeSession={activeSession!}
            updateActive={updateActive}
            groups={groups}
            sessions={sessions}
            vaultUnlocked={vaultUnlocked}
            targetUserHost={targetUserHost}
            effectiveTmuxName={effectiveTmuxName}
            setToast={setToast}
            identityCandidates={identityCandidates}
            chooseIdentity={chooseIdentity}
            sessionSettingsRef={sessionSettingsRef}
            identities={savedIdentities}
            onManageIdentities={() => setKeychainIdentitiesOpen(true)}
            onOpenLogs={() => {
              setLogsModalSessionId(activeSession?.id);
              setShowLogsModal(true);
            }}
          />
        ) : null}

      </main>
      <div className="rightDockHandles">
        <button
          type="button"
          className="rightDockHandle miniToggleBtn"
          style={{ height: 40, width: 40, padding: 0, writingMode: "horizontal-tb", display: "flex", alignItems: "center", justifyContent: "center" }}
          onClick={() => {
            const next = appTheme === "dark" ? "light" : "dark";
            setAppTheme(next);
            localStorage.setItem("dmterm:ui:theme", next);
          }}
          title={appTheme === "dark" ? "Включить светлую тему" : "Включить темную тему"}
        >
          {appTheme === "dark" ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="5" />
              <line x1="12" y1="1" x2="12" y2="3" />
              <line x1="12" y1="21" x2="12" y2="23" />
              <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
              <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
              <line x1="1" y1="12" x2="3" y2="12" />
              <line x1="21" y1="12" x2="23" y2="12" />
              <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
              <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          )}
        </button>
        <button 
          type="button" 
          className={`rightDockHandle ${showCommandsPanel ? "open" : ""}`}
          onClick={() => {
            setShowCommandsPanel((v) => {
              const next = !v;
              if (next) setShowSftp(false);
              return next;
            });
          }}
          title={t("Команды", "Commands")}
        >
          {t("Команды", "Commands")}
        </button>
        <button 
          type="button" 
          className="rightDockHandle"
          onClick={() => {
            openSftpTab(activeSession);
          }}
          title="SFTP"
        >
          SFTP
        </button>
        <button 
          type="button" 
          className={`rightDockHandle ${showLogsModal ? "open" : ""}`}
          onClick={() => {
            setLogsModalSessionId(activeSession?.id);
            setShowLogsModal(true);
          }}
          title={t("Защищённый журнал сессий (AES-256)", "Secure session logs (AES-256)")}
        >
          {t("Логи", "Logs")}
        </button>
      </div>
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
      <SessionLogsModal
        open={showLogsModal}
        initialSessionId={logsModalSessionId}
        sessions={sessions}
        onClose={() => setShowLogsModal(false)}
      />
    </div>
  );
}

