import { Fragment, memo, useCallback, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { Session } from "./models";
import type { GroupNode } from "./groupTree";
import { countSessionsUnderNode, formatPathDisplay } from "./groupTree";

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
  onReorderGroups?: (fromPathKey: string, toPathKey: string) => void;
  searchQuery?: string;
};

export type DndUi = {
  dragOverPathKey: string | null;
  onSessionDragStart: (e: DragEvent, sessionId: string) => void;
  onSessionDragEnd: () => void;
  onGroupDragOver: (e: DragEvent, pathKey: string) => void;
  onGroupDragLeave: (e: DragEvent, pathKey: string) => void;
  onGroupDrop: (e: DragEvent, pathKey: string) => void;
  ignoreNextGroupClick: () => boolean;
};

function useSessionTreeDnD(shared: SidebarShared): DndUi | null {
  const [dragOverPathKey, setDragOverPathKey] = useState<string | null>(null);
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
  }, []);

  const onGroupDragOver = useCallback((e: DragEvent, pathKey: string) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    // dragover срабатывает очень часто — без проверки React перерисовывает всё дерево на каждый тик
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
        // Fallback for single ID (older version format or pure text DND)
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
    onSessionDragStart,
    onSessionDragEnd,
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
        <span>{s.name || s.host || "без имени"}</span>
      </label>
    ) : (
      <span className="sessionItemName">{s.name || s.host || "без имени"}</span>
    );

  const tmuxPills = (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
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
      <span className="pill">{s.port || 22}</span>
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

  return (
    <div
      key={s.id}
      className={`${rowClass}${
        rowDropActive ? " sessionItem--folderDropTarget" : ""
      }`}
      title="Перетащите на другую папку или на сессию в нужной папке (Ctrl+Клик для множественного выделения)"
      onDragOver={(e) => dnd!.onGroupDragOver(e, folderPathKey)}
      onDragLeave={(e) => dnd!.onGroupDragLeave(e, folderPathKey)}
      onDrop={(e) => dnd!.onGroupDrop(e, folderPathKey)}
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
      className={`sessionGroupRow sessionGroupRow--nested${dragOver ? " sessionGroupRow--dragOver" : ""}`}
      title={dnd ? "Ветка · цель для переноса · ПКМ: меню" : "Ветка (ПКМ: меню)"}
      onClick={() => {
        if (dnd?.ignoreNextGroupClick()) return;
        setCollapsedBranches((m) => ({ ...m, [ch.pathKey]: !collapsed }));
      }}
      onDragOver={dnd ? (e) => dnd.onGroupDragOver(e, ch.pathKey) : undefined}
      onDragLeave={dnd ? (e) => dnd.onGroupDragLeave(e, ch.pathKey) : undefined}
      onDrop={dnd ? (e) => dnd.onGroupDrop(e, ch.pathKey) : undefined}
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
    <div className="sessions">
      {groupForest.map((top) => {
        const rootDragOver = !!(dnd && dnd.dragOverPathKey === top.pathKey);
        const groupCollapsed = shared.searchQuery ? false : (shared.collapsedGroups[top.pathKey] !== undefined ? !!shared.collapsedGroups[top.pathKey] : true);
        return (
        <div key={top.pathKey} className="sessionTreeRoot">
          <div
            className={`sessionGroupRow sessionGroupRow--root${rootDragOver ? " sessionGroupRow--dragOver" : ""}`}
            onClick={() => {
              if (dnd?.ignoreNextGroupClick()) return;
              shared.setCollapsedGroups((m) => ({
                ...m,
                [top.pathKey]: !groupCollapsed
              }));
            }}
            onDragOver={dnd ? (e) => dnd.onGroupDragOver(e, top.pathKey) : undefined}
            onDragLeave={dnd ? (e) => dnd.onGroupDragLeave(e, top.pathKey) : undefined}
            onDrop={dnd ? (e) => dnd.onGroupDrop(e, top.pathKey) : undefined}
            title={
              (groupCollapsed ? "Развернуть группу" : "Свернуть группу") +
              (dnd ? " · цель переноса" : "") +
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
    parts.length >= 2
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
  const baseTitle = `${s.name || s.host}\n${s.user ? s.user + "@" : ""}${s.host}:${s.port || 22}\nПКМ: меню`;
  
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
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onChange={(e) => p.setSessionTmuxEnabled(s.id, e.target.checked)}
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
            <input
              type="checkbox"
              checked={!!s.useTmux}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onChange={(e) => p.setSessionTmuxEnabled(s.id, e.target.checked)}
            />
            <span>tmux</span>
          </label>
        </>
      )}
    </button>
  );
  if (dnd && fk) {
    return (
      <div
        key={`miniWrap:${s.id}`}
        className="miniSessionDndWrap"
        onDragOver={(e) => dnd.onGroupDragOver(e, fk)}
        onDragLeave={(e) => dnd.onGroupDragLeave(e, fk)}
        onDrop={(e) => dnd.onGroupDrop(e, fk)}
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
        const branchCollapsed = p.searchQuery ? false : (p.collapsedBranches[ch.pathKey] !== undefined ? !!p.collapsedBranches[ch.pathKey] : true);
        return (
        <div key={ch.pathKey} className="compactSubgroup">
          <button
            type="button"
            className={`compactSubgroupRow compactSubgroupRow--nested${subDragOver ? " compactSubgroupRow--dragOver" : ""}`}
            title={(branchCollapsed ? "Развернуть" : "Свернуть") + (dnd ? " · цель переноса" : "") + " · ПКМ: меню"}
            onClick={() => {
              if (dnd?.ignoreNextGroupClick()) return;
              p.setCollapsedBranches((m) => ({ ...m, [ch.pathKey]: !branchCollapsed }));
            }}
            onDragOver={dnd ? (e) => dnd.onGroupDragOver(e, ch.pathKey) : undefined}
            onDragLeave={dnd ? (e) => dnd.onGroupDragLeave(e, ch.pathKey) : undefined}
            onDrop={dnd ? (e) => dnd.onGroupDrop(e, ch.pathKey) : undefined}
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
        const groupCollapsed = shared.searchQuery ? false : (shared.collapsedGroups[top.pathKey] !== undefined ? !!shared.collapsedGroups[top.pathKey] : true);
        return (
        <div key={`miniGroup:${top.pathKey}`} className="compactGroup compactTreeRoot">
          <button
            type="button"
            className={`compactGroupRow compactGroupRow--root${rootDragOver ? " compactGroupRow--dragOver" : ""}`}
            draggable={!shared.transferMode && !shared.multiMode}
            onDragStart={(e) => {
              e.dataTransfer.setData("application/x-dmterm-group", top.pathKey);
              e.dataTransfer.effectAllowed = "all";
            }}
            onClick={() => {
              if (dnd?.ignoreNextGroupClick()) return;
              shared.setCollapsedGroups((m) => ({ ...m, [top.pathKey]: !groupCollapsed }));
            }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("application/x-dmterm-group")) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
              } else if (dnd) {
                dnd.onGroupDragOver(e, top.pathKey);
              }
            }}
            onDragLeave={dnd ? (e) => dnd.onGroupDragLeave(e, top.pathKey) : undefined}
            onDrop={(e) => {
              const grp = e.dataTransfer.getData("application/x-dmterm-group");
              if (grp && grp !== top.pathKey) {
                e.preventDefault();
                e.stopPropagation();
                shared.onReorderGroups?.(grp, top.pathKey);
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
