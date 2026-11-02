import { useMemo } from "react";
import type { SavedCommand } from "./models";
import { useI18n } from "./i18n";

const UNGROUPED_KEY = "__ungrouped__";

type Props = {
  open: boolean;
  commands: SavedCommand[];
  collapsedGroups: Record<string, boolean>;
  onToggleGroup: (groupKey: string) => void;
  onClose: () => void;
  onRun: (body: string) => void;
  onAdd: () => void;
  onEdit: (c: SavedCommand) => void;
  onDelete: (c: SavedCommand) => void;
  onExportCommands: () => void;
  onImportCommands: () => void;
};

export function CommandsPanel({
  open,
  commands,
  collapsedGroups,
  onToggleGroup,
  onClose,
  onRun,
  onAdd,
  onEdit,
  onDelete,
  onExportCommands,
  onImportCommands
}: Props) {
  const { t } = useI18n();
  const ungroupedLabel = t("Без группы", "Ungrouped");
  const grouped = useMemo(() => {
    const map = new Map<string, SavedCommand[]>();
    for (const c of commands) {
      const raw = (c.group || "").trim();
      const key = raw ? raw : UNGROUPED_KEY;
      const list = map.get(key);
      if (list) list.push(c);
      else map.set(key, [c]);
    }
    const keys = [...map.keys()].sort((a, b) => {
      if (a === UNGROUPED_KEY) return 1;
      if (b === UNGROUPED_KEY) return -1;
      return a.localeCompare(b, "ru");
    });
    return keys.map((k) => ({
      key: k,
      label: k === UNGROUPED_KEY ? ungroupedLabel : k,
      items: (map.get(k) || []).slice().sort((a, b) => (a.title || "").localeCompare(b.title || "", "ru"))
    }));
  }, [commands, ungroupedLabel]);

  return (
    <div className={`rightDrawer ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="commandsDrawerHeader">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            {t("Команды", "Commands")}
          </span>
          <button type="button" className="iconBtn" title={t("Закрыть", "Close")} aria-label={t("Закрыть панель команд", "Close commands panel")} onClick={onClose}>
            <span className="icon">×</span>
          </button>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn secondary" style={{ flex: 1 }} onClick={onExportCommands}>
            {t("Выгрузить…", "Export…")}
          </button>
          <button type="button" className="btn secondary" style={{ flex: 1 }} onClick={onImportCommands}>
            {t("Загрузить…", "Import…")}
          </button>
        </div>
        <button type="button" className="btn secondary" style={{ width: "100%" }} onClick={onAdd}>
          {t("＋ Добавить", "＋ Add")}
        </button>
      </div>
      <div className="commandsDrawerList">
        {commands.length === 0 ? (
          <div className="muted" style={{ fontSize: 12, padding: "8px 4px" }}>
            {t("Пока пусто.", "No commands yet.")}
          </div>
        ) : (
          grouped.map((g) => {
            const collapsed = !!collapsedGroups[g.key];
            return (
              <div key={`cg:${g.key}`} className="commandsDrawerGroup">
                <button
                  type="button"
                  className="commandsDrawerGroupRow"
                  onClick={() => onToggleGroup(g.key)}
                  title={collapsed ? t("Развернуть группу", "Expand group") : t("Свернуть группу", "Collapse group")}
                >
                  <span className="commandsDrawerGroupChevron">{collapsed ? "▸" : "▾"}</span>
                  <span className="commandsDrawerGroupName">{g.label}</span>
                  <span className="commandsDrawerGroupCount">{g.items.length}</span>
                </button>
                {!collapsed ? (
                  <div className="commandsDrawerGroupBody">
                    {g.items.map((c) => (
                      <div key={c.id} className="commandLine">
                        <button
                          type="button"
                          className="btn secondary commandRun"
                          title={c.body.length > 200 ? `${c.body.slice(0, 200)}…` : c.body}
                          onClick={() => onRun(c.body)}
                        >
                          {c.title || t("без названия", "untitled")}
                        </button>
                        <button type="button" className="btn secondary commandIconBtn" title={t("Изменить", "Edit")} onClick={() => onEdit(c)}>
                          ✎
                        </button>
                        <button
                          type="button"
                          className="btn secondary commandIconBtn"
                          title={t("Удалить", "Delete")}
                          onClick={() => {
                            if (window.confirm(t(`Удалить команду «${c.title}»?`, `Delete command "${c.title}"?`))) onDelete(c);
                          }}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
