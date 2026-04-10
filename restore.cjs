const fs = require('fs');

// 1. App.tsx
let app = fs.readFileSync('src/ui/App.tsx', 'utf-8');
app = app.replace(
  /<SftpPanel session=\{activeSession\} isExpanded=\{showSftp\} onToggle=\{.*?\} \/>\n\s*<CommandsPanel[\s\S]*?\/>/,
  `{showSftp ? <SftpPanel session={activeSession} onClose={() => setShowSftp(false)} /> : null}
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
          />`
);

fs.writeFileSync('src/ui/App.tsx', app);

// 2. CommandsPanel.tsx
const commandsPanelStr = `import { useMemo } from "react";
import type { SavedCommand } from "./models";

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
      label: k === UNGROUPED_KEY ? "Без группы" : k,
      items: (map.get(k) || []).slice().sort((a, b) => (a.title || "").localeCompare(b.title || "", "ru"))
    }));
  }, [commands]);

  return (
    <div className={\`commandsDrawer \${open ? "open" : ""}\`} aria-hidden={!open}>
      <div className="commandsDrawerHeader">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            Команды
          </span>
          <button type="button" className="iconBtn" title="Закрыть" aria-label="Закрыть панель команд" onClick={onClose}>
            <span className="icon">×</span>
          </button>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn secondary" style={{ flex: 1 }} onClick={onExportCommands}>
            Выгрузить…
          </button>
          <button type="button" className="btn secondary" style={{ flex: 1 }} onClick={onImportCommands}>
            Загрузить…
          </button>
        </div>
        <button type="button" className="btn secondary" style={{ width: "100%" }} onClick={onAdd}>
          ＋ Добавить
        </button>
      </div>
      <div className="commandsDrawerList">
        {commands.length === 0 ? (
          <div className="muted" style={{ fontSize: 12, padding: "8px 4px" }}>
            Пока пусто.
          </div>
        ) : (
          grouped.map((g) => {
            const collapsed = !!collapsedGroups[g.key];
            return (
              <div key={\`cg:\${g.key}\`} className="commandsDrawerGroup">
                <button
                  type="button"
                  className="commandsDrawerGroupRow"
                  onClick={() => onToggleGroup(g.key)}
                  title={collapsed ? "Развернуть группу" : "Свернуть группу"}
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
                          title={c.body.length > 200 ? \`\${c.body.slice(0, 200)}…\` : c.body}
                          onClick={() => onRun(c.body)}
                        >
                          {c.title || "без названия"}
                        </button>
                        <button type="button" className="btn secondary commandIconBtn" title="Изменить" onClick={() => onEdit(c)}>
                          ✎
                        </button>
                        <button
                          type="button"
                          className="btn secondary commandIconBtn"
                          title="Удалить"
                          onClick={() => {
                            if (window.confirm(\`Удалить команду «\${c.title}»?\`)) onDelete(c);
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
`;
fs.writeFileSync('src/ui/CommandsPanel.tsx', commandsPanelStr);

console.log("Restored App and Commands");
