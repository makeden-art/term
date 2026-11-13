import { Fragment, memo, useCallback, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { Session } from "./models";
import type { GroupNode } from "./groupTree";
import { countSessionsUnderNode, formatPathDisplay } from "./groupTree";
import { t } from "./i18n";

export const DMTERM_SESSION_DRAG_MIME = "application/x-dmterm-session-id";

export type SidebarShared = {
  sessions: Session[];
  activeSessionId: string;
  setActiveSessionId: (id: string) => void;
  openSshTabForSession: (s: Session) => void | Promise<void>;
  setSessionMenu: (v: { x: number; y: number; sessionId: string }) => void;
  setGroupMenu: (v: { x: number; y: number; pathKey: string }) => void;
  setSessionTmuxEnabled: (id: string, on: boolean) => void;
  transferMode: boolean;
  multiMode: boolean;
  transferSelectedGroups: Record<string, boolean>;
  transferSelectedSessions: Record<string, boolean>;
  setTransferSelectedSessions: (fn: (m: Record<string, boolean>) => Record<string, boolean>) => void;
  multiSelectedGroups: Record<string, boolean>;
  multiSelectedSessions: Record<string, boolean>;
  setMultiSelectedSessions: (fn: (m: Record<string, boolean>) => Record<string, boolean>) => void;
  ctrlSelectedSessions: Record<string, boolean>;
  setCtrlSelectedSessions: (fn: (m: Record<string, boolean>) => Record<string, boolean>) => void;
  transferSelectedBranches: Record<string, boolean>;
  multiSelectedBranches: Record<string, boolean>;
  setGroupSelected: (topPathKey: string, on: boolean) => void;
  setMultiGroupSelected: (topPathKey: string, on: boolean) => void;
  setTransferBranchSelected: (pathKey: string, on: boolean) => void;
  setMultiBranchSelected: (pathKey: string, on: boolean) => void;
  collapsedGroups: Record<string, boolean>;
  setCollapsedGroups: (fn: (m: Record<string, boolean>) => Record<string, boolean>) => void;
  collapsedBranches: Record<string, boolean>;
  setCollapsedBranches: (fn: (m: Record<string, boolean>) => Record<string, boolean>) => void;
  /** Перенос сессии в ветку (pathKey как в дереве, напр. PROXMOX|DEV) */
  moveSessionToGroupPath?: (sessionId: string, targetPathKey: string) => void;
  moveSessionsToGroupPath?: (sessionIds: string[], targetPathKey: string) => void;
  onReorderGroups?: (fromPathKey: string, toPathKey: string, position?: "before" | "after") => void;
  onReorderSessions?: (draggedIds: string[], targetId: string, position: "before" | "after") => void;
  searchQuery?: string;
};

export type DndUi = {
  dragOverPathKey: string | null;
  dragOverSession: { id: string; position: "before" | "after" } | null;
  dragOverGroup: { pathKey: string; position: "before" | "after" } | null;
  onSessionDragStart: (e: DragEvent, sessionId: string) => void;
  onSessionDragEnd: () => void;
  onSessionReorderDragOver: (e: DragEvent, targetSessionId: string) => void;
  onSessionReorderDragLeave: (e: DragEvent, targetSessionId: string) => void;
  onSessionReorderDrop: (e: DragEvent, targetSessionId: string, folderPathKey: string) => void;
  onGroupDragStart: (e: DragEvent, pathKey: string) => void;
  onGroupReorderDragOver: (e: DragEvent, pathKey: string) => void;
  onGroupReorderDragLeave: (e: DragEvent, pathKey: string) => void;
  onGroupReorderDrop: (e: DragEvent, pathKey: string) => void;
  onGroupDragOver: (e: DragEvent, pathKey: string) => void;
  onGroupDragLeave: (e: DragEvent, pathKey: string) => void;
  onGroupDrop: (e: DragEvent, pathKey: string) => void;
  ignoreNextGroupClick: () => boolean;
};

function useSessionTreeDnD(shared: SidebarShared): DndUi | null {
  const [dragOverPathKey, setDragOverPathKey] = useState<string | null>(null);
  const [dragOverSession, setDragOverSession] = useState<{ id: string; position: "before" | "after" } | null>(null);
  const [dragOverGroup, setDragOverGroup] = useState<{ pathKey: string; position: "before" | "after" } | null>(null);
  const skipGroupClickRef = useRef(false);

  const onSessionDragStart = useCallback(
    (e: DragEvent, sessionId: string) => {
      let idsToDrag = [sessionId];
      if (shared.ctrlSelectedSessions[sessionId]) {
        idsToDrag = Object.keys(shared.ctrlSelectedSessions).filter((id) => shared.ctrlSelectedSessions[id]);
      }
      
      const payload = JSON.stringify(idsToDrag);
      e.dataTransfer.setData(DMTERM_SESSION_DRAG_MIME, payload);
      e.dataTransfer.setData("text/plain", payload);
      e.dataTransfer.effectAllowed = "all";
    },
    [shared.ctrlSelectedSessions]
  );

  const onSessionDragEnd = useCallback(() => {
    setDragOverPathKey(null);
    setDragOverSession(null);
    setDragOverGroup(null);
  }, []);

  const onSessionReorderDragOver = useCallback((e: DragEvent, targetSessionId: string) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const position = (e.clientY - rect.top) > (rect.height / 2) ? "after" : "before";
    setDragOverSession((prev) => (prev?.id === targetSessionId && prev?.position === position ? prev : { id: targetSessionId, position }));
  }, []);

  const onSessionReorderDragLeave = useCallback((e: DragEvent, targetSessionId: string) => {
    const rel = e.relatedTarget as Node | null;
    if (rel && (e.currentTarget as HTMLElement).contains(rel)) return;
    setDragOverSession((prev) => (prev?.id === targetSessionId ? null : prev));
  }, []);

  const onSessionReorderDrop = useCallback((e: DragEvent, targetSessionId: string, folderPathKey: string) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const isAfter = (e.clientY - rect.top) > (rect.height / 2);
    const position = dragOverSession?.id === targetSessionId ? dragOverSession.position : (isAfter ? "after" : "before");
    setDragOverSession(null);
    setDragOverPathKey(null);

    const rawData = e.dataTransfer.getData(DMTERM_SESSION_DRAG_MIME) || e.dataTransfer.getData("text/plain").trim();
    if (!rawData) return;
    try {
      const payload = JSON.parse(rawData);
      const ids: string[] = Array.isArray(payload) ? payload : [String(payload)];
      if (ids.length > 0 && shared.onReorderSessions) {
        shared.onReorderSessions(ids, targetSessionId, position);
        shared.setCtrlSelectedSessions(() => ({}));
        return;
      }
    } catch {
      if (shared.onReorderSessions) {
        shared.onReorderSessions([rawData], targetSessionId, position);
        return;
      }
    }
    if (shared.moveSessionToGroupPath) {
      shared.moveSessionToGroupPath(rawData, folderPathKey);
    }
  }, [dragOverSession, shared]);

  const onGroupDragStart = useCallback((e: DragEvent, pathKey: string) => {
    e.dataTransfer.setData("application/x-dmterm-group", pathKey);
    e.dataTransfer.effectAllowed = "move";
  }, []);

  const onGroupReorderDragOver = useCallback((e: DragEvent, pathKey: string) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const position = (e.clientY - rect.top) > (rect.height / 2) ? "after" : "before";
    setDragOverGroup((prev) => (prev?.pathKey === pathKey && prev?.position === position ? prev : { pathKey, position }));
  }, []);

  const onGroupReorderDragLeave = useCallback((e: DragEvent, pathKey: string) => {
    const rel = e.relatedTarget as Node | null;
    if (rel && (e.currentTarget as HTMLElement).contains(rel)) return;
    setDragOverGroup((prev) => (prev?.pathKey === pathKey ? null : prev));
  }, []);

  const onGroupReorderDrop = useCallback((e: DragEvent, pathKey: string) => {
    e.preventDefault();
    e.stopPropagation();
    skipGroupClickRef.current = true;
    const position = dragOverGroup?.pathKey === pathKey ? dragOverGroup.position : "before";
    setDragOverGroup(null);
    setDragOverPathKey(null);

    const fromKey = e.dataTransfer.getData("application/x-dmterm-group");
    if (fromKey && fromKey !== pathKey && shared.onReorderGroups) {
      shared.onReorderGroups(fromKey, pathKey, position);
      return;
    }
  }, [dragOverGroup, shared]);

  const onGroupDragOver = useCallback((e: DragEvent, pathKey: string) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    setDragOverPathKey((prev) => (prev === pathKey ? prev : pathKey));
  }, []);

  const onGroupDragLeave = useCallback((e: DragEvent, pathKey: string) => {
    const rel = e.relatedTarget as Node | null;
    if (rel && e.currentTarget.contains(rel)) return;
    setDragOverPathKey((prev) => (prev === pathKey ? null : prev));
  }, []);

  const onGroupDrop = useCallback(
    (e: DragEvent, pathKey: string) => {
      e.preventDefault();
      e.stopPropagation();
      skipGroupClickRef.current = true;
      setDragOverPathKey(null);
      setDragOverGroup(null);
      setDragOverSession(null);

      const grp = e.dataTransfer.getData("application/x-dmterm-group");
      if (grp && grp !== pathKey) {
        shared.onReorderGroups?.(grp, pathKey, "before");
        return;
      }

      const rawData =
        e.dataTransfer.getData(DMTERM_SESSION_DRAG_MIME) || e.dataTransfer.getData("text/plain").trim();
      if (!rawData) return;
      
      try {
        const payload = JSON.parse(rawData);
        if (Array.isArray(payload) && payload.length > 0 && shared.moveSessionsToGroupPath) {
          shared.moveSessionsToGroupPath(payload, pathKey);
          shared.setCtrlSelectedSessions(() => ({}));
          return;
        }
      } catch (err) {
        if (shared.moveSessionToGroupPath) {
          shared.moveSessionToGroupPath(rawData, pathKey);
        }
      }
    },
    [shared]
  );

  const ignoreNextGroupClick = useCallback(() => {
    if (!skipGroupClickRef.current) return false;
    skipGroupClickRef.current = false;
    return true;
  }, []);

  if (!shared.moveSessionToGroupPath || shared.transferMode || shared.multiMode) return null;

  return {
    dragOverPathKey,
    dragOverSession,
    dragOverGroup,
    onSessionDragStart,
    onSessionDragEnd,
    onSessionReorderDragOver,
    onSessionReorderDragLeave,
    onSessionReorderDrop,
    onGroupDragStart,
    onGroupReorderDragOver,
    onGroupReorderDragLeave,
    onGroupReorderDrop,
    onGroupDragOver,
    onGroupDragLeave,
    onGroupDrop,
    ignoreNextGroupClick
  };
}

function sessionRowFull(
  s: Session,
  opts: Pick<
    SidebarShared,
    | "activeSessionId"
    | "setActiveSessionId"
    | "openSshTabForSession"
    | "setSessionMenu"
    | "setSessionTmuxEnabled"
    | "transferMode"
    | "multiMode"
    | "transferSelectedSessions"
    | "setTransferSelectedSessions"
    | "multiSelectedSessions"
    | "setMultiSelectedSessions"
    | "ctrlSelectedSessions"
    | "setCtrlSelectedSessions"
    | "setTransferBranchSelected"
    | "setMultiBranchSelected"
  >,
  dnd: DndUi | null,
  folderPathKey: string
) {
  const {
    activeSessionId,
    setActiveSessionId,
    openSshTabForSession,
    setSessionMenu,
    setSessionTmuxEnabled,
    transferMode,
    multiMode,
    transferSelectedSessions,
    setTransferSelectedSessions,
    multiSelectedSessions,
    setMultiSelectedSessions,
    ctrlSelectedSessions,
    setCtrlSelectedSessions,
    setTransferBranchSelected,
    setMultiBranchSelected
  } = opts;
  const canDnD = !!dnd;
  const rowDropActive = !!(dnd && dnd.dragOverPathKey === folderPathKey);

  const nameEl =
    transferMode || multiMode ? (
      <label className="sessionItemTitleLabel">
        <input
          type="checkbox"
          checked={transferMode ? !!transferSelectedSessions[s.id] : !!multiSelectedSessions[s.id]}
          onChange={(e) => {
            const on = e.target.checked;
            if (transferMode) {
              setTransferSelectedSessions((m) => ({ ...m, [s.id]: on }));
              if (!on) setTransferBranchSelected(folderPathKey, false);
            } else {
              setMultiSelectedSessions((m) => ({ ...m, [s.id]: on }));
              if (!on) setMultiBranchSelected(folderPathKey, false);
            }
          }}
          onClick={(e) => e.stopPropagation()}
        />
        <span>{s.kind === "spice" || s.kind === "vnc" || s.kind === "rdp" ? "🖥️ " : ""}{s.name || s.host || t("без имени", "untitled")}</span>
      </label>
    ) : (
      <span className="sessionItemName">{s.kind === "spice" || s.kind === "vnc" || s.kind === "rdp" ? "🖥️ " : ""}{s.name || s.host || t("без имени", "untitled")}</span>
    );

  const isRdp = s.kind === "rdp" || s.port === 3389 || (s.name && /\brdp\b/i.test(s.name));
  const isVnc = s.kind === "vnc" || s.port === 5900;
  const isSpice = s.kind === "spice" || s.port === 5901;

  const tmuxPills = (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      {isRdp ? (
        <span className="pill" style={{ color: "#58a6ff", borderColor: "rgba(56, 139, 253, 0.4)", fontWeight: 600 }}>RDP</span>
      ) : isVnc ? (
        <span className="pill" style={{ color: "#3fb950", borderColor: "rgba(63, 185, 80, 0.4)", fontWeight: 600 }}>VNC</span>
      ) : isSpice ? (
        <span className="pill" style={{ color: "#d29922", borderColor: "rgba(210, 153, 34, 0.4)", fontWeight: 600 }}>SPICE</span>
      ) : (
        <label
          className="pill"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}
          title="tmux: включить/выключить"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <input
            type="checkbox"
            checked={!!s.useTmux}
            onChange={(e) => setSessionTmuxEnabled(s.id, e.target.checked)}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          />
          tmux
        </label>
      )}
      <span className="pill">{s.port || (isRdp ? 3389 : isVnc ? 5900 : isSpice ? 5901 : 22)}</span>
    </div>
  );

  const hostLine = (
    <div className="muted" style={{ fontSize: 12 }}>
      {s.user ? `${s.user}@` : ""}
      {s.host || "host?"}
    </div>
  );

  const isCtrlSelected = !!ctrlSelectedSessions[s.id];
  const rowClass = `sessionItem ${s.id === activeSessionId ? "active" : ""} ${isCtrlSelected ? "ctrlSelected" : ""}`;

  if (!canDnD) {
    return (
      <div
        key={s.id}
        className={rowClass}
        onClick={!isCtrlSelected ? () => setActiveSessionId(s.id) : undefined}
        onMouseDown={(e) => {
          if (e.button === 2) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            setCtrlSelectedSessions((m) => {
              const next = { ...m };
              if (Object.keys(next).length === 0 && activeSessionId && activeSessionId !== s.id) {
                next[activeSessionId] = true;
              }
              if (next[s.id]) delete next[s.id];
              else next[s.id] = true;
              return next;
            });
            return;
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
          <b className="sessionItemTitleText">{nameEl}</b>
          {tmuxPills}
        </div>
        {hostLine}
      </div>
    );
  }

  const isDropBefore = dnd?.dragOverSession?.id === s.id && dnd.dragOverSession.position === "before";
  const isDropAfter = dnd?.dragOverSession?.id === s.id && dnd.dragOverSession.position === "after";

  return (
    <div
      key={s.id}
      className={`${rowClass}${
        rowDropActive ? " sessionItem--folderDropTarget" : ""
      }${isDropBefore ? " sessionItem--dropBefore" : ""}${isDropAfter ? " sessionItem--dropAfter" : ""}`}
      title="Перетащите для изменения порядка хостов или переноса в другую ветку (Ctrl+Клик для множественного выделения)"
      onDragOver={(e) => {
        if (!dnd) return;
        if (e.dataTransfer.types.includes(DMTERM_SESSION_DRAG_MIME) || e.dataTransfer.types.includes("text/plain")) {
          dnd.onSessionReorderDragOver(e, s.id);
        } else {
          dnd.onGroupDragOver(e, folderPathKey);
        }
      }}
      onDragLeave={(e) => {
        if (!dnd) return;
        dnd.onSessionReorderDragLeave(e, s.id);
        dnd.onGroupDragLeave(e, folderPathKey);
      }}
      onDrop={(e) => {
        if (!dnd) return;
        if (e.dataTransfer.types.includes(DMTERM_SESSION_DRAG_MIME) || e.dataTransfer.getData(DMTERM_SESSION_DRAG_MIME)) {
          dnd.onSessionReorderDrop(e, s.id, folderPathKey);
        } else {
          dnd.onGroupDrop(e, folderPathKey);
        }
      }}
      onClick={() => setActiveSessionId(s.id)}
      onMouseDown={(e) => {
        if (e.button === 2) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          setCtrlSelectedSessions((m) => {
            const next = { ...m };
            if (Object.keys(next).length === 0 && activeSessionId && activeSessionId !== s.id) {
              next[activeSessionId] = true;
            }
            if (next[s.id]) delete next[s.id];
            else next[s.id] = true;
            return next;
          });
          return;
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
      <div className="sessionItemInnerSplit">
        <div
          className="sessionItemDragSurface sessionItem--draggable"
          draggable
          onDragStart={(e) => dnd!.onSessionDragStart(e, s.id)}
          onDragEnd={() => dnd!.onSessionDragEnd()}
        >
          <div className="sessionTitle">
            <b className="sessionItemTitleText">{nameEl}</b>
          </div>
          {hostLine}
        </div>
        <div
          className="sessionItemTools"
          onMouseDown={(e) => e.stopPropagation()}
          style={{ display: "flex", gap: 8, alignItems: "center", flexShrink: 0 }}
        >
          {tmuxPills}
        </div>
      </div>
    </div>
  );
}

function folderHeaderFull(ch: GroupNode, p: SidebarShared, dnd: DndUi | null) {
  const dragOver = !!(dnd && dnd.dragOverPathKey === ch.pathKey);
  const isGroupDropBefore = dnd?.dragOverGroup?.pathKey === ch.pathKey && dnd.dragOverGroup.position === "before";
  const isGroupDropAfter = dnd?.dragOverGroup?.pathKey === ch.pathKey && dnd.dragOverGroup.position === "after";
  const {
    transferMode,
    multiMode,
    transferSelectedSessions,
    multiSelectedSessions,
    setTransferSelectedSessions,
    setMultiSelectedSessions,
    transferSelectedBranches,
    multiSelectedBranches,
    setTransferBranchSelected,
    setMultiBranchSelected,
    collapsedBranches,
    setCollapsedBranches,
    setGroupMenu
  } = p;
  const collapsed = p.searchQuery ? false : (collapsedBranches[ch.pathKey] !== undefined ? !!collapsedBranches[ch.pathKey] : true);
  return (
    <div
      className={`sessionGroupRow sessionGroupRow--nested${dragOver ? " sessionGroupRow--dragOver" : ""}${isGroupDropBefore ? " sessionGroupRow--dropBefore" : ""}${isGroupDropAfter ? " sessionGroupRow--dropAfter" : ""}`}
      draggable={!transferMode && !multiMode}
      onDragStart={dnd ? (e) => dnd.onGroupDragStart(e, ch.pathKey) : undefined}
      title={dnd ? "Ветка · перетащите для смены порядка веток · цель для переноса хостов · ПКМ: меню" : "Ветка (ПКМ: меню)"}
      onClick={() => {
        if (dnd?.ignoreNextGroupClick()) return;
        setCollapsedBranches((m) => ({ ...m, [ch.pathKey]: !collapsed }));
      }}
      onDragOver={dnd ? (e) => {
        if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
          dnd.onGroupReorderDragOver(e, ch.pathKey);
        } else {
          dnd.onGroupDragOver(e, ch.pathKey);
        }
      } : undefined}
      onDragLeave={dnd ? (e) => {
        dnd.onGroupReorderDragLeave(e, ch.pathKey);
        dnd.onGroupDragLeave(e, ch.pathKey);
      } : undefined}
      onDrop={dnd ? (e) => {
        if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
          dnd.onGroupReorderDrop(e, ch.pathKey);
        } else {
          dnd.onGroupDrop(e, ch.pathKey);
        }
      } : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setGroupMenu({ x: e.clientX, y: e.clientY, pathKey: ch.pathKey });
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (dnd?.ignoreNextGroupClick()) return;
          setCollapsedBranches((m) => ({ ...m, [ch.pathKey]: !collapsed }));
        }
      }}
    >
      <div className="sessionGroupLeft">
        <span className="miniIcon">{collapsed ? "▸" : "▾"}</span>
        <div className="sessionGroup">
          <span className="sessionGroupName">
            {transferMode || multiMode ? (
              <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <input
                  type="checkbox"
                  checked={
                    transferMode ? !!transferSelectedBranches[ch.pathKey] : !!multiSelectedBranches[ch.pathKey]
                  }
                  onChange={(e) => {
                    const on = e.target.checked;
                    if (transferMode) setTransferBranchSelected(ch.pathKey, on);
                    else setMultiBranchSelected(ch.pathKey, on);
                  }}
                  onClick={(e) => e.stopPropagation()}
                />
                <span title={formatPathDisplay(ch.pathKey)}>{ch.segment}</span>
              </label>
            ) : (
              <span title={formatPathDisplay(ch.pathKey)}>{ch.segment}</span>
            )}
          </span>
        </div>
      </div>
      <span className="sessionGroupCount">{countSessionsUnderNode(ch)}</span>
    </div>
  );
}

function renderFullBranches(node: GroupNode, p: SidebarShared, dnd: DndUi | null): ReactNode {
  return (
    <>
      {node.children.map((ch) => {
        const branchCollapsed = p.searchQuery ? false : (p.collapsedBranches[ch.pathKey] !== undefined ? !!p.collapsedBranches[ch.pathKey] : true);
        return (
          <Fragment key={ch.pathKey}>
            {folderHeaderFull(ch, p, dnd)}
            {!branchCollapsed ? (
              <div
                className="sessionTreeNested"
                onDragOver={dnd ? (e) => dnd.onGroupDragOver(e, ch.pathKey) : undefined}
                onDragLeave={dnd ? (e) => dnd.onGroupDragLeave(e, ch.pathKey) : undefined}
                onDrop={dnd ? (e) => dnd.onGroupDrop(e, ch.pathKey) : undefined}
              >
                {ch.sessions.map((s) => sessionRowFull(s, { ...p }, dnd, ch.pathKey))}
                {renderFullBranches(ch, p, dnd)}
              </div>
            ) : null}
          </Fragment>
        );
      })}
    </>
  );
}

export const FullSessionSidebarTree = memo(function FullSessionSidebarTree(p: SidebarShared & { groupForest: GroupNode[] }) {
  const { groupForest, ...shared } = p;
  const dnd = useSessionTreeDnD(shared);
  return (
    <div
      className="sessions"
      onDragOver={dnd ? (e) => {
        if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }
      } : undefined}
      onDrop={dnd ? (e) => {
        if (e.dataTransfer.types.includes("application/x-dmterm-group") && groupForest.length > 0) {
          const fromKey = e.dataTransfer.getData("application/x-dmterm-group");
          if (!fromKey) return;
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          if (e.clientY < rect.top + 36 && shared.onReorderGroups) {
            e.preventDefault();
            e.stopPropagation();
            shared.onReorderGroups(fromKey, groupForest[0].pathKey, "before");
          } else if (e.clientY > rect.bottom - 36 && shared.onReorderGroups) {
            e.preventDefault();
            e.stopPropagation();
            shared.onReorderGroups(fromKey, groupForest[groupForest.length - 1].pathKey, "after");
          }
        }
      } : undefined}
    >
      {groupForest.map((top) => {
        const rootDragOver = !!(dnd && dnd.dragOverPathKey === top.pathKey);
        const isGroupDropBefore = dnd?.dragOverGroup?.pathKey === top.pathKey && dnd.dragOverGroup.position === "before";
        const isGroupDropAfter = dnd?.dragOverGroup?.pathKey === top.pathKey && dnd.dragOverGroup.position === "after";
        const groupCollapsed = shared.searchQuery ? false : (shared.collapsedGroups[top.pathKey] !== undefined ? !!shared.collapsedGroups[top.pathKey] : true);
        return (
        <div key={top.pathKey} className="sessionTreeRoot">
          <div
            className={`sessionGroupRow sessionGroupRow--root${rootDragOver ? " sessionGroupRow--dragOver" : ""}${isGroupDropBefore ? " sessionGroupRow--dropBefore" : ""}${isGroupDropAfter ? " sessionGroupRow--dropAfter" : ""}`}
            draggable={!shared.transferMode && !shared.multiMode}
            onDragStart={dnd ? (e) => dnd.onGroupDragStart(e, top.pathKey) : undefined}
            onClick={() => {
              if (dnd?.ignoreNextGroupClick()) return;
              shared.setCollapsedGroups((m) => ({
                ...m,
                [top.pathKey]: !groupCollapsed
              }));
            }}
            onDragOver={dnd ? (e) => {
              if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
                dnd.onGroupReorderDragOver(e, top.pathKey);
              } else {
                dnd.onGroupDragOver(e, top.pathKey);
              }
            } : undefined}
            onDragLeave={dnd ? (e) => {
              dnd.onGroupReorderDragLeave(e, top.pathKey);
              dnd.onGroupDragLeave(e, top.pathKey);
            } : undefined}
            onDrop={dnd ? (e) => {
              if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
                dnd.onGroupReorderDrop(e, top.pathKey);
              } else {
                dnd.onGroupDrop(e, top.pathKey);
              }
            } : undefined}
            title={
              (groupCollapsed ? "Развернуть группу" : "Свернуть группу") +
              " · Перетащите для смены порядка веток" +
              (dnd ? " · цель переноса хостов" : "") +
              " · ПКМ: меню"
            }
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              shared.setGroupMenu({ x: e.clientX, y: e.clientY, pathKey: top.pathKey });
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (dnd?.ignoreNextGroupClick()) return;
                shared.setCollapsedGroups((m) => ({ ...m, [top.pathKey]: !groupCollapsed }));
              }
            }}
          >
            <div className="sessionGroupLeft">
              <span className="miniIcon">{groupCollapsed ? "▸" : "▾"}</span>
              <div className="sessionGroup">
                <span className="sessionGroupName">
                  {shared.transferMode || shared.multiMode ? (
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={
                          shared.transferMode
                            ? !!shared.transferSelectedGroups[top.pathKey]
                            : !!shared.multiSelectedGroups[top.pathKey]
                        }
                        onChange={(e) =>
                          shared.transferMode
                            ? shared.setGroupSelected(top.pathKey, e.target.checked)
                            : shared.setMultiGroupSelected(top.pathKey, e.target.checked)
                        }
                        onClick={(e) => e.stopPropagation()}
                      />
                      <span title={formatPathDisplay(top.pathKey)}>{top.segment}</span>
                    </label>
                  ) : (
                    <span title={formatPathDisplay(top.pathKey)}>{top.segment}</span>
                  )}
                </span>
              </div>
            </div>
            <span className="sessionGroupCount">{countSessionsUnderNode(top)}</span>
          </div>

          {groupCollapsed ? null : (
            <div
              className="sessionTreeNested sessionTreeNested--root"
              onDragOver={dnd ? (e) => dnd.onGroupDragOver(e, top.pathKey) : undefined}
              onDragLeave={dnd ? (e) => dnd.onGroupDragLeave(e, top.pathKey) : undefined}
              onDrop={dnd ? (e) => dnd.onGroupDrop(e, top.pathKey) : undefined}
            >
              {top.sessions.map((s) => sessionRowFull(s, { ...shared }, dnd, top.pathKey))}
              {renderFullBranches(top, shared, dnd)}
            </div>
          )}
        </div>
        );
      })}
    </div>
  );
});

type Mini = { s: Session; abbr: string; short: string };

function toMini(s: Session): Mini {
  const label = (s.name || s.host || "?").trim();
  const cleaned = label.replace(/[^a-zA-Z0-9а-яА-Я]+/g, " ").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  const abbrRaw =
    s.kind === "rdp"
      ? "RDP"
      : s.kind === "spice"
      ? "SPC"
      : s.kind === "vnc"
      ? "VNC"
      : parts.length >= 2
      ? `${parts[0][0] || ""}${parts[1][0] || ""}`
      : (cleaned.slice(0, 3) || label.slice(0, 3) || "?");
  const abbr = abbrRaw.toUpperCase().slice(0, 3) || "?";
  const short = label.length > 12 ? `${label.slice(0, 12)}…` : label;
  return { s, abbr, short };
}

function miniSessionBtn(
  item: Mini,
  p: Pick<
    SidebarShared,
    | "activeSessionId"
    | "setActiveSessionId"
    | "openSshTabForSession"
    | "setSessionMenu"
    | "setSessionTmuxEnabled"
    | "multiMode"
    | "multiSelectedSessions"
    | "setMultiSelectedSessions"
    | "ctrlSelectedSessions"
    | "setCtrlSelectedSessions"
  > & { indented: boolean; dnd?: DndUi | null; folderPathKey?: string }
) {
  const { s, abbr, short } = item;
  const dnd = p.dnd ?? null;
  const fk = p.folderPathKey;
  const rowDrop = !!(dnd && fk && dnd.dragOverPathKey === fk);
  const isGraphical = s.kind === "spice" || s.kind === "vnc" || s.kind === "rdp";
  const prefix = s.kind === "rdp" ? "[RDP] " : s.kind === "spice" ? "[SPICE] " : s.kind === "vnc" ? "[VNC] " : "";
  const defPort = s.kind === "rdp" ? 3389 : s.kind === "spice" ? 5901 : s.kind === "vnc" ? 5900 : 22;
  const baseTitle = `${prefix}${s.name || s.host}\n${isGraphical ? "" : (s.user ? s.user + "@" : "")}${s.host}:${s.port || defPort}\nПКМ: меню`;
  
  const isCtrlSelected = !!p.ctrlSelectedSessions[s.id];
  const btnClass = `miniSessionBtn ${p.indented ? "miniSessionBtnIndented" : ""} ${p.multiMode ? "miniSessionBtnMulti" : ""} ${
    s.id === p.activeSessionId ? "active" : ""
  } ${isCtrlSelected ? "ctrlSelected" : ""}${dnd ? " miniSessionBtn--draggable" : ""}${rowDrop ? " miniSessionBtn--folderDropTarget" : ""}`;

  const btn = (
    <button
      type="button"
      draggable={!!dnd}
      onDragStart={
        dnd
          ? (e) => {
              dnd.onSessionDragStart(e, s.id);
              e.stopPropagation();
            }
          : undefined
      }
      onDragEnd={
        dnd
          ? (e) => {
              dnd.onSessionDragEnd();
              e.stopPropagation();
            }
          : undefined
      }
      className={btnClass}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest(".miniTmuxToggle, .compactMultiPick")) return;
        p.setActiveSessionId(s.id);
      }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest(".miniTmuxToggle, .compactMultiPick")) return;
        void p.openSshTabForSession(s);
      }}
      onMouseDown={(e) => {
        if (e.button === 2) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          p.setCtrlSelectedSessions((m) => {
            const next = { ...m };
            if (Object.keys(next).length === 0 && p.activeSessionId && p.activeSessionId !== s.id) {
              next[p.activeSessionId] = true;
            }
            if (next[s.id]) delete next[s.id];
            else next[s.id] = true;
            return next;
          });
          return;
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        p.setSessionMenu({ x: e.clientX, y: e.clientY, sessionId: s.id });
      }}
      title={dnd ? `${baseTitle}\nПеретащите на группу или на сессию внутри неё` : baseTitle}
    >
      <span className="miniSessionIcon">{abbr}</span>
      {p.multiMode ? (
        <>
          <label
            className="compactMultiPick"
            title="выбрать"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={!!p.multiSelectedSessions[s.id]}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onChange={(e) => p.setMultiSelectedSessions((m) => ({ ...m, [s.id]: e.target.checked }))}
            />
          </label>
          <span className="miniSessionName">{short}</span>
          <span className="miniBadge">{s.port || (isRdp ? 3389 : isVnc ? 5900 : isSpice ? 5901 : 22)}</span>
          {isRdp ? (
            <span className="miniBadge" style={{ color: "#58a6ff", fontWeight: 600 }}>RDP</span>
          ) : isVnc ? (
            <span className="miniBadge" style={{ color: "#3fb950", fontWeight: 600 }}>VNC</span>
          ) : isSpice ? (
            <span className="miniBadge" style={{ color: "#d29922", fontWeight: 600 }}>SPICE</span>
          ) : (
            <label
              className="miniTmuxToggle"
              title="tmux: включить/выключить"
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <input
                type="checkbox"
                checked={!!s.useTmux}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onChange={(e) => p.setSessionTmuxEnabled(s.id, e.target.checked)}
              />
              <span>tmux</span>
            </label>
          )}
          <span className="miniSessionSubline">
            {s.user ? `${s.user}@` : ""}
            {s.host || "host?"}
          </span>
        </>
      ) : (
        <>
          <span className="miniSessionName">{short}</span>
          <span className="miniBadge">{s.port || (isRdp ? 3389 : isVnc ? 5900 : isSpice ? 5901 : 22)}</span>
          {isRdp ? (
            <span className="miniBadge" style={{ color: "#58a6ff", fontWeight: 600 }}>RDP</span>
          ) : isVnc ? (
            <span className="miniBadge" style={{ color: "#3fb950", fontWeight: 600 }}>VNC</span>
          ) : isSpice ? (
            <span className="miniBadge" style={{ color: "#d29922", fontWeight: 600 }}>SPICE</span>
          ) : (
            <label
              className="miniTmuxToggle"
              title="tmux: включить/выключить"
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <input
                type="checkbox"
                checked={!!s.useTmux}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onChange={(e) => p.setSessionTmuxEnabled(s.id, e.target.checked)}
              />
              <span>tmux</span>
            </label>
          )}
        </>
      )}
    </button>
  );
  if (dnd && fk) {
    const isDropBefore = dnd.dragOverSession?.id === s.id && dnd.dragOverSession.position === "before";
    const isDropAfter = dnd.dragOverSession?.id === s.id && dnd.dragOverSession.position === "after";
    return (
      <div
        key={`miniWrap:${s.id}`}
        className={`miniSessionDndWrap${isDropBefore ? " miniSessionBtn--dropBefore" : ""}${isDropAfter ? " miniSessionBtn--dropAfter" : ""}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(DMTERM_SESSION_DRAG_MIME) || e.dataTransfer.types.includes("text/plain")) {
            dnd.onSessionReorderDragOver(e, s.id);
          } else {
            dnd.onGroupDragOver(e, fk);
          }
        }}
        onDragLeave={(e) => {
          dnd.onSessionReorderDragLeave(e, s.id);
          dnd.onGroupDragLeave(e, fk);
        }}
        onDrop={(e) => {
          if (e.dataTransfer.types.includes(DMTERM_SESSION_DRAG_MIME) || e.dataTransfer.getData(DMTERM_SESSION_DRAG_MIME)) {
            dnd.onSessionReorderDrop(e, s.id, fk);
          } else {
            dnd.onGroupDrop(e, fk);
          }
        }}
      >
        {btn}
      </div>
    );
  }
  return <Fragment key={`mini:${s.id}`}>{btn}</Fragment>;
}

function renderCompactBranches(node: GroupNode, p: SidebarShared, dnd: DndUi | null): ReactNode {
  return (
    <>
      {node.children.map((ch) => {
        const subDragOver = !!(dnd && dnd.dragOverPathKey === ch.pathKey);
        const isGroupDropBefore = dnd?.dragOverGroup?.pathKey === ch.pathKey && dnd.dragOverGroup.position === "before";
        const isGroupDropAfter = dnd?.dragOverGroup?.pathKey === ch.pathKey && dnd.dragOverGroup.position === "after";
        const branchCollapsed = p.searchQuery ? false : (p.collapsedBranches[ch.pathKey] !== undefined ? !!p.collapsedBranches[ch.pathKey] : true);
        return (
        <div key={ch.pathKey} className="compactSubgroup">
          <button
            type="button"
            className={`compactSubgroupRow compactSubgroupRow--nested${subDragOver ? " compactSubgroupRow--dragOver" : ""}${isGroupDropBefore ? " compactSubgroupRow--dropBefore" : ""}${isGroupDropAfter ? " compactSubgroupRow--dropAfter" : ""}`}
            draggable={!p.transferMode && !p.multiMode}
            onDragStart={dnd ? (e) => dnd.onGroupDragStart(e, ch.pathKey) : undefined}
            title={(branchCollapsed ? "Развернуть" : "Свернуть") + " · Перетащите для смены порядка веток" + (dnd ? " · цель переноса хостов" : "") + " · ПКМ: меню"}
            onClick={() => {
              if (dnd?.ignoreNextGroupClick()) return;
              p.setCollapsedBranches((m) => ({ ...m, [ch.pathKey]: !branchCollapsed }));
            }}
            onDragOver={dnd ? (e) => {
              if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
                dnd.onGroupReorderDragOver(e, ch.pathKey);
              } else {
                dnd.onGroupDragOver(e, ch.pathKey);
              }
            } : undefined}
            onDragLeave={dnd ? (e) => {
              dnd.onGroupReorderDragLeave(e, ch.pathKey);
              dnd.onGroupDragLeave(e, ch.pathKey);
            } : undefined}
            onDrop={dnd ? (e) => {
              if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
                dnd.onGroupReorderDrop(e, ch.pathKey);
              } else {
                dnd.onGroupDrop(e, ch.pathKey);
              }
            } : undefined}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              p.setGroupMenu({ x: e.clientX, y: e.clientY, pathKey: ch.pathKey });
            }}
          >
            <span className="compactGroupLeft">
              <span className="miniIcon">{branchCollapsed ? "▸" : "▾"}</span>
              {p.transferMode || p.multiMode ? (
                <label
                  className="compactGroupMultiLabel"
                  title="выбрать ветку"
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={
                      p.transferMode ? !!p.transferSelectedBranches[ch.pathKey] : !!p.multiSelectedBranches[ch.pathKey]
                    }
                    onChange={(e) =>
                      p.transferMode
                        ? p.setTransferBranchSelected(ch.pathKey, e.target.checked)
                        : p.setMultiBranchSelected(ch.pathKey, e.target.checked)
                    }
                  />
                  <span className="compactGroupLabel" title={formatPathDisplay(ch.pathKey)}>
                    {ch.segment}
                  </span>
                </label>
              ) : (
                <span className="compactGroupLabel" title={formatPathDisplay(ch.pathKey)}>
                  {ch.segment}
                </span>
              )}
            </span>
            <span className="compactCount">{countSessionsUnderNode(ch)}</span>
          </button>
          {!branchCollapsed ? (
            <div
              className="compactSessionTreeNested"
              onDragOver={dnd ? (e) => dnd.onGroupDragOver(e, ch.pathKey) : undefined}
              onDragLeave={dnd ? (e) => dnd.onGroupDragLeave(e, ch.pathKey) : undefined}
              onDrop={dnd ? (e) => dnd.onGroupDrop(e, ch.pathKey) : undefined}
            >
              {ch.sessions.map((s) =>
                miniSessionBtn(toMini(s), { ...p, indented: false, dnd, folderPathKey: ch.pathKey })
              )}
              {renderCompactBranches(ch, p, dnd)}
            </div>
          ) : null}
        </div>
        );
      })}
    </>
  );
}

export const CompactSessionSidebarBlock = memo(function CompactSessionSidebarBlock(p: SidebarShared & { groupForest: GroupNode[] }) {
  const { groupForest, ...shared } = p;
  const dnd = useSessionTreeDnD(shared);
  return (
    <>
      {groupForest.map((top) => {
        const rootDragOver = !!(dnd && dnd.dragOverPathKey === top.pathKey);
        const isGroupDropBefore = dnd?.dragOverGroup?.pathKey === top.pathKey && dnd.dragOverGroup.position === "before";
        const isGroupDropAfter = dnd?.dragOverGroup?.pathKey === top.pathKey && dnd.dragOverGroup.position === "after";
        const groupCollapsed = shared.searchQuery ? false : (shared.collapsedGroups[top.pathKey] !== undefined ? !!shared.collapsedGroups[top.pathKey] : true);
        return (
        <div key={`miniGroup:${top.pathKey}`} className="compactGroup compactTreeRoot">
          <button
            type="button"
            className={`compactGroupRow compactGroupRow--root${rootDragOver ? " compactGroupRow--dragOver" : ""}${isGroupDropBefore ? " compactGroupRow--dropBefore" : ""}${isGroupDropAfter ? " compactGroupRow--dropAfter" : ""}`}
            draggable={!shared.transferMode && !shared.multiMode}
            onDragStart={(e) => {
              if (dnd) dnd.onGroupDragStart(e, top.pathKey);
              else {
                e.dataTransfer.setData("application/x-dmterm-group", top.pathKey);
                e.dataTransfer.effectAllowed = "all";
              }
            }}
            onClick={() => {
              if (dnd?.ignoreNextGroupClick()) return;
              shared.setCollapsedGroups((m) => ({ ...m, [top.pathKey]: !groupCollapsed }));
            }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
                if (dnd) dnd.onGroupReorderDragOver(e, top.pathKey);
                else {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                }
              } else if (dnd) {
                dnd.onGroupDragOver(e, top.pathKey);
              }
            }}
            onDragLeave={dnd ? (e) => {
              dnd.onGroupReorderDragLeave(e, top.pathKey);
              dnd.onGroupDragLeave(e, top.pathKey);
            } : undefined}
            onDrop={(e) => {
              if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
                if (dnd) dnd.onGroupReorderDrop(e, top.pathKey);
                else {
                  const grp = e.dataTransfer.getData("application/x-dmterm-group");
                  if (grp && grp !== top.pathKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    shared.onReorderGroups?.(grp, top.pathKey);
                  }
                }
                return;
              }
              if (dnd) dnd.onGroupDrop(e, top.pathKey);
            }}
            title={
              (groupCollapsed ? "Развернуть группу" : "Свернуть группу") +
              " · Перетащите для смены порядка групп" +
              (dnd ? " · цель переноса хостов" : "") +
              " · ПКМ: меню"
            }
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              shared.setGroupMenu({ x: e.clientX, y: e.clientY, pathKey: top.pathKey });
            }}
          >
            <span className="compactGroupLeft">
              <span className="miniIcon">{groupCollapsed ? "▸" : "▾"}</span>
              {shared.transferMode || shared.multiMode ? (
                <label
                  className="compactGroupMultiLabel"
                  title="выбрать всю группу"
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={
                      shared.transferMode
                        ? !!shared.transferSelectedGroups[top.pathKey]
                        : !!shared.multiSelectedGroups[top.pathKey]
                    }
                    onChange={(e) =>
                      shared.transferMode
                        ? shared.setGroupSelected(top.pathKey, e.target.checked)
                        : shared.setMultiGroupSelected(top.pathKey, e.target.checked)
                    }
                  />
                  <span className="compactGroupLabel" title={formatPathDisplay(top.pathKey)}>
                    {top.segment}
                  </span>
                </label>
              ) : (
                <span className="compactGroupLabel" title={formatPathDisplay(top.pathKey)}>
                  {top.segment}
                </span>
              )}
            </span>
            <span className="compactCount">{countSessionsUnderNode(top)}</span>
          </button>
          {groupCollapsed ? null : (
            <div
              className="compactSessionTreeNested compactSessionTreeNested--root"
              onDragOver={dnd ? (e) => dnd.onGroupDragOver(e, top.pathKey) : undefined}
              onDragLeave={dnd ? (e) => dnd.onGroupDragLeave(e, top.pathKey) : undefined}
              onDrop={dnd ? (e) => dnd.onGroupDrop(e, top.pathKey) : undefined}
            >
              {top.sessions.map((s) =>
                miniSessionBtn(toMini(s), { ...shared, indented: false, dnd, folderPathKey: top.pathKey })
              )}
              {renderCompactBranches(top, shared, dnd)}
            </div>
          )}
        </div>
        );
      })}
    </>
  );
});
