const fs = require('fs');

let content = fs.readFileSync('src/ui/CommandsPanel.tsx', 'utf-8');

// 1. Props
content = content.replace(
  `  open: boolean;
  commands: SavedCommand[];
  collapsedGroups: Record<string, boolean>;
  onToggleGroup: (groupKey: string) => void;
  onClose: () => void;`,
  `  isExpanded: boolean;
  onToggle: () => void;
  commands: SavedCommand[];
  collapsedGroups: Record<string, boolean>;
  onToggleGroup: (groupKey: string) => void;`
);

content = content.replace(
  `export function CommandsPanel({
  open,
  commands,
  collapsedGroups,
  onToggleGroup,
  onClose,`,
  `export function CommandsPanel({
  isExpanded,
  onToggle,
  commands,
  collapsedGroups,
  onToggleGroup,`
);

// 2. Root and Header replace
const oldRoot = `    <div className={\`commandsDrawer \${open ? "open" : ""}\`} aria-hidden={!open}>
      <div className="commandsDrawerHeader">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            Команды
          </span>
          <button type="button" className="iconBtn" title="Закрыть" aria-label="Закрыть панель команд" onClick={onClose}>
            <span className="icon">×</span>
          </button>
        </div>`;

const newRoot = `    <div className="card" style={!isExpanded ? { height: "auto", display: "block", padding: "6px 10px", paddingBottom: "7px", minHeight: 0 } : undefined}>
      <div 
        className="commandsDrawerHeader" 
        style={{ cursor: "pointer", userSelect: "none", marginBottom: isExpanded ? 8 : 0, padding: 0 }} 
        onClick={onToggle}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div className="muted" style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "center", color: isExpanded ? "var(--muted)" : "rgba(255,255,255,0.7)" }}>
            <span style={{ fontSize: 14 }}>{isExpanded ? "▾" : "▴"}</span> Команды
          </div>
        </div>
      </div>
      
      {isExpanded && (
        <>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>`;

content = content.replace(oldRoot, newRoot);

// Remove the `        <div style={{ display: "flex", gap: 8 }}>` from original which was right after `</div>`
content = content.replace(
  `        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn secondary" style={{ flex: 1 }} onClick={onExportCommands}>`,
  `          <button type="button" className="btn secondary" style={{ flex: 1 }} onClick={onExportCommands}>`
);

// Close out the `</>` condition at the bottom
const oldClose = `      </div>\n    </div>\n  );\n}`;
const newClose = `      </div>\n      </>\n      )}     \n    </div>\n  );\n}`;

content = content.replace(oldClose, newClose);

fs.writeFileSync('src/ui/CommandsPanel.tsx', content);
console.log("Patched CommandsPanel.tsx");
