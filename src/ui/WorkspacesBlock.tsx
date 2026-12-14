import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { Session, Tab, Workspace } from "./models";
import { computeGridDimensions } from "./layoutTree";
import { useI18n } from "./i18n";

export interface WorkspacesBlockProps {
  workspaces: Workspace[];
  sessions: Session[];
  activeTab: Tab | null;
  openWorkspaceIds?: string[];
  onOpenWorkspace: (ws: Workspace) => void | Promise<void>;
  onCloseWorkspace?: (ws: Workspace) => void | Promise<void>;
  onSaveWorkspace: (ws: Workspace) => void;
  onDeleteWorkspace: (id: string) => void;
  onReorderWorkspaces?: (workspaces: Workspace[]) => void;
}

export const WorkspacesBlock = memo(function WorkspacesBlock({
  workspaces,
  sessions,
  activeTab,
  openWorkspaceIds = [],
  onOpenWorkspace,
  onCloseWorkspace,
  onSaveWorkspace,
  onDeleteWorkspace,
  onReorderWorkspaces
}: WorkspacesBlockProps) {
  const { t, lang } = useI18n();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("dmterm:ui:workspacesCollapsed") === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("dmterm:ui:workspacesCollapsed", collapsed ? "1" : "0");
    } catch {}
    window.api?.configSaveUiState?.({ workspacesCollapsed: collapsed });
  }, [collapsed]);
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [editingWs, setEditingWs] = useState<Workspace | null>(null);
  const [draggedWsId, setDraggedWsId] = useState<string | null>(null);
  const [dragOverWsId, setDragOverWsId] = useState<string | null>(null);

  // Form state inside modal
  const [name, setName] = useState<string>("");
  const [description, setDescription] = useState<string>("");
  const [selectedSessionIds, setSelectedSessionIds] = useState<Record<string, boolean>>({});
  const [layout, setLayout] = useState<"grid" | "split" | "vertical" | "mux">("grid");
  const [gridCols, setGridCols] = useState<number | "">("");
  const [searchFilter, setSearchFilter] = useState<string>("");
  const [collapsedPickerGroups, setCollapsedPickerGroups] = useState<Record<string, boolean>>({});
  const backdropMouseDownRef = useRef(false);

  const sessionMap = useMemo(() => {
    return new Map<string, Session>(sessions.map((s) => [s.id, s]));
  }, [sessions]);

  const openCreateModal = () => {
    setEditingWs(null);
    setName("");
    setDescription("");
    setLayout("grid");
    setGridCols("");
    setSearchFilter("");

    // If active tab has panes with sessions, pre-select them!
    const activeSessionIds: Record<string, boolean> = {};
    if (activeTab?.panes) {
      for (const p of activeTab.panes) {
        if (p.sessionId) {
          activeSessionIds[p.sessionId] = true;
        }
      }
    }
    setSelectedSessionIds(activeSessionIds);
    setModalOpen(true);
  };

  const openEditModal = (ws: Workspace) => {
    setEditingWs(ws);
    setName(ws.name);
    setDescription(ws.description || "");
    setLayout(ws.layout || "split");
    setGridCols(ws.gridCols && ws.gridCols > 0 ? ws.gridCols : "");
    setSearchFilter("");
    const sel: Record<string, boolean> = {};
    for (const sid of ws.sessionIds) {
      sel[sid] = true;
    }
    setSelectedSessionIds(sel);
    setModalOpen(true);
  };

  const handleSave = () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const sessionIds = Object.keys(selectedSessionIds).filter((id) => selectedSessionIds[id]);
    if (sessionIds.length === 0) return;

    const ws: Workspace = {
      id: editingWs?.id || `ws-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: trimmedName,
      description: description.trim(),
      sessionIds,
      layout,
      gridCols: layout === "grid" && typeof gridCols === "number" && gridCols > 0 ? gridCols : undefined
    };
    onSaveWorkspace(ws);
    setModalOpen(false);
  };

  const filteredSessions = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => {
      const n = (s.name || "").toLowerCase();
      const h = (s.host || "").toLowerCase();
      const u = (s.user || "").toLowerCase();
      const g = (s.group || "").toLowerCase();
      return n.includes(q) || h.includes(q) || u.includes(q) || g.includes(q);
    });
  }, [sessions, searchFilter]);

  const groupedFilteredSessions = useMemo(() => {
    const ungroupedLabel = t("Без проекта", "Ungrouped");
    const map = new Map<string, Session[]>();
    for (const s of filteredSessions) {
      const g = (s.group || "").trim() || ungroupedLabel;
      const arr = map.get(g);
      if (arr) arr.push(s);
      else map.set(g, [s]);
    }
    const entries = Array.from(map.entries());
    entries.sort((a, b) => {
      if (a[0] === ungroupedLabel) return 1;
      if (b[0] === ungroupedLabel) return -1;
      return a[0].localeCompare(b[0], "ru", { sensitivity: "base" });
    });
    return entries.map(([groupName, items]) => ({ groupName, items }));
  }, [filteredSessions, t]);

  return (
    <>
      <div
        className="card row"
        style={{
          margin: "0 8px 8px 8px",
          padding: "8px 10px",
          minWidth: 0,
          maxWidth: "calc(100% - 16px)",
          width: "calc(100% - 16px)",
          boxSizing: "border-box",
          flexShrink: 0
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
            maxWidth: "100%",
            width: "100%",
            boxSizing: "border-box"
          }}
          onClick={() => setCollapsed((v) => !v)}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0, flex: "1 1 auto", overflow: "hidden" }}>
            <span className="icon" style={{ fontSize: 11, flexShrink: 0 }}>
              {collapsed ? "▸" : "▾"}
            </span>
            <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              🗂️ {t("Рабочие пространства", "Workspaces")}
            </span>
            <span className="miniBadge" style={{ fontSize: 10, padding: "1px 6px", flexShrink: 0 }}>
              {workspaces.length}
            </span>
          </div>
          <div style={{ display: "flex", gap: 4, flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="iconBtn"
              style={{ padding: "2px 7px", fontSize: 12, flexShrink: 0 }}
              onClick={openCreateModal}
              title={t("Создать новое рабочее пространство", "Create new workspace")}
            >
              +
            </button>
          </div>
        </div>

        {!collapsed && (
          <div className="workspacesScrollList" style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4, minWidth: 0, maxWidth: "100%", width: "100%", boxSizing: "border-box", maxHeight: "200px", overflowY: "auto", overflowX: "hidden", paddingRight: 4, scrollbarWidth: "thin" }}>
            {workspaces.length === 0 ? (
              <div className="muted" style={{ fontSize: 11, padding: "4px 2px" }}>
                {t("Нет сохранённых пространств. Нажмите + для создания набора серверов.", "No saved workspaces. Click + to create a server set.")}
              </div>
            ) : (
              workspaces.map((ws) => {
                const count = ws.sessionIds.length;
                const names = ws.sessionIds
                  .map((id) => sessionMap.get(id)?.name || sessionMap.get(id)?.host)
                  .filter(Boolean)
                  .slice(0, 3)
                  .join(", ");
                const previewText = count > 3 ? `${names}… (+${count - 3})` : names;
                const serversCountText = lang === "ru"
                  ? `${count} ${count === 1 ? "сервер" : count < 5 ? "сервера" : "серверов"}`
                  : `${count} ${count === 1 ? "server" : "servers"}`;
                const gridBadge =
                  ws.layout === "grid" && count >= 2
                    ? (() => {
                        const d = computeGridDimensions(count, ws.gridCols);
                        return `⊞ ${d.cols}×${d.rows}`;
                      })()
                    : "";

                return (
                  <div
                    key={ws.id}
                    className="sessionItem"
                    draggable={true}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("application/x-dmterm-workspace", ws.id);
                      e.dataTransfer.effectAllowed = "move";
                      setDraggedWsId(ws.id);
                    }}
                    onDragEnd={() => {
                      setDraggedWsId(null);
                      setDragOverWsId(null);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (draggedWsId && draggedWsId !== ws.id) {
                        setDragOverWsId(ws.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverWsId === ws.id) setDragOverWsId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const fromId = draggedWsId || e.dataTransfer.getData("application/x-dmterm-workspace");
                      setDraggedWsId(null);
                      setDragOverWsId(null);
                      if (!fromId || fromId === ws.id) return;
                      const fromIdx = workspaces.findIndex((w) => w.id === fromId);
                      const toIdx = workspaces.findIndex((w) => w.id === ws.id);
                      if (fromIdx < 0 || toIdx < 0) return;
                      const next = [...workspaces];
                      const [moved] = next.splice(fromIdx, 1);
                      next.splice(toIdx, 0, moved);
                      onReorderWorkspaces?.(next);
                    }}
                    style={{
                      padding: "6px 8px",
                      borderRadius: 6,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      minWidth: 0,
                      maxWidth: "100%",
                      width: "100%",
                      boxSizing: "border-box",
                      overflow: "hidden",
                      cursor: "grab",
                      flexShrink: 0,
                      minHeight: 34,
                      borderTop: dragOverWsId === ws.id ? "2px solid #4ea1ff" : "1px solid transparent",
                      opacity: draggedWsId === ws.id ? 0.4 : 1,
                      transition: "opacity 0.15s ease"
                    }}
                    onDoubleClick={() => void onOpenWorkspace(ws)}
                    title={t("Двойной клик: подключиться · Перетащите для смены порядка", "Double-click: connect · Drag to reorder")}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          fontWeight: 500,
                          fontSize: 12
                        }}
                      >
                        <span>🗂️</span>
                        <span className="wsPrivacyTitle" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {ws.name}
                        </span>
                        {gridBadge ? (
                          <span className="miniBadge" style={{ fontSize: 9, padding: "0 5px", flexShrink: 0, opacity: 0.85 }}>
                            {gridBadge}
                          </span>
                        ) : null}
                      </div>
                      <div
                        className="muted wsPrivacySubtitle"
                        style={{
                          fontSize: 10,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          marginTop: 2
                        }}
                      >
                        {serversCountText}: {previewText}
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                      {(() => {
                        const isOpen = openWorkspaceIds.includes(ws.id);
                        return (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isOpen}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isOpen) {
                                void onCloseWorkspace?.(ws);
                              } else {
                                void onOpenWorkspace(ws);
                              }
                            }}
                            title={
                              isOpen
                                ? t("Выключить (закрыть рабочее пространство)", "Turn off (close workspace)")
                                : t("Включить (подключиться ко всем серверам)", "Turn on (connect to all servers)")
                            }
                            style={{
                              position: "relative",
                              width: 30,
                              height: 16,
                              borderRadius: 999,
                              border: isOpen ? "1px solid #2ea44f" : "1px solid var(--border)",
                              background: isOpen ? "#2ea44f" : "rgba(128, 128, 128, 0.28)",
                              padding: 0,
                              cursor: "pointer",
                              transition: "background 0.15s ease, border-color 0.15s ease",
                              flexShrink: 0,
                            }}
                          >
                            <span
                              style={{
                                position: "absolute",
                                top: 1,
                                left: isOpen ? 15 : 1,
                                width: 12,
                                height: 12,
                                borderRadius: "50%",
                                background: "#ffffff",
                                boxShadow: "0 1px 2px rgba(0,0,0,0.35)",
                                transition: "left 0.15s ease",
                              }}
                            />
                          </button>
                        );
                      })()}
                      <button
                        type="button"
                        className="iconBtn"
                        style={{ padding: "3px 6px", fontSize: 11 }}
                        onClick={() => openEditModal(ws)}
                        title={t("Редактировать", "Edit")}
                      >
                        ✏️
                      </button>
                      <button
                        type="button"
                        className="iconBtn"
                        style={{ padding: "3px 6px", fontSize: 11 }}
                        onClick={() => {
                          if (window.confirm(t(`Удалить рабочее пространство «${ws.name}»?`, `Delete workspace "${ws.name}"?`))) {
                            onDeleteWorkspace(ws.id);
                          }
                        }}
                        title={t("Удалить", "Delete")}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Modal: Create / Edit Workspace */}
      {modalOpen && (
        <div
          className="modalOverlay"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10000,
            background: "rgba(0,0,0,0.65)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16
          }}
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && backdropMouseDownRef.current) {
              setModalOpen(false);
            }
            backdropMouseDownRef.current = false;
          }}
        >
          <div
            className="modal"
            style={{
              width: "100%",
              maxWidth: 540,
              maxHeight: "85vh",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              padding: 18,
              background: "var(--panel)",
              color: "var(--text)",
              border: "1px solid var(--border)",
              boxShadow: "0 16px 48px rgba(0,0,0,0.45)"
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ fontSize: 15, fontWeight: 600 }}>
                {editingWs ? t("Редактировать рабочее пространство", "Edit Workspace") : t("Новое рабочее пространство (Workspace)", "New Workspace")}
              </div>
              <button
                type="button"
                className="iconBtn"
                onClick={() => setModalOpen(false)}
                style={{ fontSize: 16, padding: "2px 8px" }}
              >
                ×
              </button>
            </div>

            <div className="field">
              <label>{t("Название пространства", "Workspace name")}</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("например, Production Cluster или Monitoring Stack", "e.g. Production Cluster or Monitoring Stack")}
                autoFocus
              />
            </div>

            <div className="field">
              <label>{t("Расположение терминалов", "Terminal layout")}</label>
              <select value={layout} onChange={(e) => setLayout(e.target.value as "grid" | "split" | "vertical" | "mux")}>
                <option value="grid">{t("Сетка (авто, напр. 2×2, 4×2, 4×4)", "Grid (auto, e.g. 2×2, 4×2, 4×4)")}</option>
                <option value="split">{t("Горизонтально (в ряд)", "Horizontal (side by side)")}</option>
                <option value="vertical">{t("Вертикально (стопкой)", "Vertical (stacked)")}</option>
                <option value="mux">{t("Мультиплекс (вкладки / стек)", "Multiplex (tabs / stacked)")}</option>
              </select>
            </div>

            {layout === "grid" && (
              <div className="field" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <label style={{ margin: 0, whiteSpace: "nowrap" }}>{t("Колонок в сетке", "Grid columns")}</label>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1 }}>
                  <select
                    value={gridCols === "" ? "" : String(gridCols)}
                    onChange={(e) => setGridCols(e.target.value ? Number(e.target.value) : "")}
                  >
                    <option value="">{t("Авто", "Auto")}</option>
                    <option value="2">2</option>
                    <option value="3">3</option>
                    <option value="4">4</option>
                    <option value="5">5</option>
                    <option value="6">6</option>
                  </select>
                  {(() => {
                    const selCount = Object.values(selectedSessionIds).filter(Boolean).length;
                    if (selCount < 2) return null;
                    const dims = computeGridDimensions(selCount, typeof gridCols === "number" ? gridCols : undefined);
                    return (
                      <span className="miniBadge" style={{ fontSize: 11, padding: "2px 8px", flexShrink: 0 }}>
                        ⊞ {dims.cols}×{dims.rows}
                      </span>
                    );
                  })()}
                </div>
              </div>
            )}

            <div className="field" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                <label style={{ margin: 0 }}>
                  {t("Выберите серверы", "Select servers")} ({Object.values(selectedSessionIds).filter(Boolean).length} {t("выбрано", "selected")})
                </label>
                <div style={{ display: "flex", gap: 8, fontSize: 11 }}>
                  <button
                    type="button"
                    className="btn secondary"
                    style={{ padding: "2px 6px", fontSize: 10 }}
                    onClick={() => {
                      const sel: Record<string, boolean> = {};
                      for (const s of sessions) sel[s.id] = true;
                      setSelectedSessionIds(sel);
                    }}
                  >
                    {t("Выбрать все", "Select all")}
                  </button>
                  <button
                    type="button"
                    className="btn secondary"
                    style={{ padding: "2px 6px", fontSize: 10 }}
                    onClick={() => setSelectedSessionIds({})}
                  >
                    {t("Снять все", "Clear all")}
                  </button>
                </div>
              </div>

              <input
                style={{ marginBottom: 8, fontSize: 12, padding: "4px 8px" }}
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder={t("Быстрый поиск серверов...", "Quick search servers...")}
              />

              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  background: "var(--bg)",
                  maxHeight: 240,
                  padding: 6
                }}
              >
                {groupedFilteredSessions.length === 0 ? (
                  <div className="muted" style={{ padding: 10, textAlign: "center", fontSize: 12 }}>
                    {t("Серверы не найдены", "No servers found")}
                  </div>
                ) : (
                  groupedFilteredSessions.map(({ groupName, items }) => {
                    const isSearching = searchFilter.trim().length > 0;
                    const isGroupCollapsed = !isSearching && !!collapsedPickerGroups[groupName];
                    const selectedInGroup = items.filter((s) => !!selectedSessionIds[s.id]).length;
                    const allGroupSelected = items.length > 0 && selectedInGroup === items.length;
                    return (
                      <div key={groupName} style={{ marginBottom: 6 }}>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            padding: "5px 8px",
                            borderRadius: 6,
                            background: "var(--panel)",
                            border: "1px solid var(--border)",
                            cursor: "pointer",
                            userSelect: "none",
                            marginBottom: isGroupCollapsed ? 0 : 4
                          }}
                          onClick={() =>
                            setCollapsedPickerGroups((prev) => ({ ...prev, [groupName]: !prev[groupName] }))
                          }
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                            <span style={{ fontSize: 11, opacity: 0.75 }}>{isGroupCollapsed ? "▸" : "▾"}</span>
                            <span style={{ fontSize: 12, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              📁 {groupName}
                            </span>
                            <span className="miniBadge" style={{ fontSize: 10, padding: "1px 6px" }}>
                              {selectedInGroup > 0 ? `${selectedInGroup}/${items.length}` : items.length}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn secondary"
                            style={{ padding: "2px 6px", fontSize: 10, flexShrink: 0 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSessionIds((prev) => {
                                const next = { ...prev };
                                for (const s of items) next[s.id] = !allGroupSelected;
                                return next;
                              });
                            }}
                          >
                            {allGroupSelected ? t("Снять группу", "Clear group") : t("Выбрать группу", "Select group")}
                          </button>
                        </div>

                        {!isGroupCollapsed && (
                          <div style={{ paddingLeft: 10 }}>
                            {items.map((s) => {
                              const isChecked = !!selectedSessionIds[s.id];
                              return (
                                <label
                                  key={s.id}
                                  style={{
                                    display: "flex",
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: 10,
                                    padding: "5px 8px",
                                    borderRadius: 6,
                                    cursor: "pointer",
                                    userSelect: "none",
                                    background: isChecked ? "rgba(78, 161, 255, 0.15)" : "transparent",
                                    marginBottom: 2,
                                    width: "100%",
                                    boxSizing: "border-box"
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    style={{
                                      margin: 0,
                                      padding: 0,
                                      width: 14,
                                      height: 14,
                                      flexShrink: 0,
                                      cursor: "pointer",
                                      accentColor: "var(--accent)"
                                    }}
                                    onChange={(e) => {
                                      const val = e.target.checked;
                                      setSelectedSessionIds((m) => ({ ...m, [s.id]: val }));
                                    }}
                                  />
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                      {s.name ? (
                                        <span>
                                          {s.name} <span className="muted" style={{ fontWeight: 400, fontSize: 11 }}>({s.user ? `${s.user}@` : ""}{s.host}{s.port ? `:${s.port}` : ""})</span>
                                        </span>
                                      ) : (
                                        `${s.user ? s.user + "@" : ""}${s.host}${s.port ? `:${s.port}` : ""}`
                                      )}
                                    </div>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button type="button" className="btn secondary" onClick={() => setModalOpen(false)}>
                {t("Отмена", "Cancel")}
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleSave}
                disabled={!name.trim() || Object.values(selectedSessionIds).filter(Boolean).length === 0}
              >
                {editingWs ? t("Сохранить изменения", "Save changes") : t("Создать Workspace", "Create Workspace")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
});
