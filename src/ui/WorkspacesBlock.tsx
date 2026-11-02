import { memo, useEffect, useMemo, useState } from "react";
import type { Session, Tab, Workspace } from "./models";
import { useI18n } from "./i18n";

export interface WorkspacesBlockProps {
  workspaces: Workspace[];
  sessions: Session[];
  activeTab: Tab | null;
  onOpenWorkspace: (ws: Workspace) => void | Promise<void>;
  onSaveWorkspace: (ws: Workspace) => void;
  onDeleteWorkspace: (id: string) => void;
  onReorderWorkspaces?: (workspaces: Workspace[]) => void;
}

export const WorkspacesBlock = memo(function WorkspacesBlock({
  workspaces,
  sessions,
  activeTab,
  onOpenWorkspace,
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
  const [layout, setLayout] = useState<"split" | "mux">("split");
  const [searchFilter, setSearchFilter] = useState<string>("");

  const sessionMap = useMemo(() => {
    return new Map<string, Session>(sessions.map((s) => [s.id, s]));
  }, [sessions]);

  const openCreateModal = () => {
    setEditingWs(null);
    setName("");
    setDescription("");
    setLayout("split");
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
      layout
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
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {ws.name}
                        </span>
                      </div>
                      <div
                        className="muted"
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

                    <div style={{ display: "flex", alignItems: "center", gap: 3, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="iconBtn"
                        style={{ padding: "3px 6px", fontSize: 11 }}
                        onClick={() => void onOpenWorkspace(ws)}
                        title={t("Подключиться ко всем серверам", "Connect to all servers")}
                      >
                        ▶
                      </button>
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
          onClick={() => setModalOpen(false)}
        >
          <div
            className="card"
            style={{
              width: "100%",
              maxWidth: 520,
              maxHeight: "85vh",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              padding: 18,
              boxShadow: "0 12px 36px rgba(0,0,0,0.6)"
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
              <select value={layout} onChange={(e) => setLayout(e.target.value as "split" | "mux")}>
                <option value="split">{t("Сплит (разделение по сетке / горизонтали)", "Split (grid / tiled layout)")}</option>
                <option value="mux">{t("Мультиплекс (вкладки / стек)", "Multiplex (tabs / stacked)")}</option>
              </select>
            </div>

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
                  background: "rgba(0,0,0,0.15)",
                  maxHeight: 220,
                  padding: 6
                }}
              >
                {filteredSessions.length === 0 ? (
                  <div className="muted" style={{ padding: 10, textAlign: "center", fontSize: 12 }}>
                    {t("Серверы не найдены", "No servers found")}
                  </div>
                ) : (
                  filteredSessions.map((s) => {
                    const isChecked = !!selectedSessionIds[s.id];
                    return (
                      <label
                        key={s.id}
                        style={{
                          display: "flex",
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 10,
                          padding: "6px 10px",
                          borderRadius: 6,
                          cursor: "pointer",
                          userSelect: "none",
                          background: isChecked ? "rgba(78, 161, 255, 0.15)" : "transparent",
                          marginBottom: 4,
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
                        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                          <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {s.name ? (
                              <span>
                                {s.name} <span className="muted" style={{ fontWeight: 400, fontSize: 11 }}>({s.user ? `${s.user}@` : ""}{s.host}{s.port ? `:${s.port}` : ""})</span>
                              </span>
                            ) : (
                              `${s.user ? s.user + "@" : ""}${s.host}${s.port ? `:${s.port}` : ""}`
                            )}
                          </div>
                          {s.group && (
                            <div className="muted" style={{ fontSize: 10, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              📁 {s.group}
                            </div>
                          )}
                        </div>
                      </label>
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
