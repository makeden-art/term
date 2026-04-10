const fs = require('fs');
let code = fs.readFileSync('src/ui/App.tsx', 'utf8');

code = code.replace(
  `          <CommandsPanel
            open={showCommandsPanel}
            commands={savedCommands}
            collapsedGroups={collapsedCommandGroups}
            onToggleGroup={(key) => setCollapsedCommandGroups((m) => ({ ...m, [key]: !m[key] }))}
            onClose={() => setShowCommandsPanel(false)}`,
  `          <CommandsPanel
            isExpanded={showCommandsPanel}
            commands={savedCommands}
            collapsedGroups={collapsedCommandGroups}
            onToggleGroup={(key) => setCollapsedCommandGroups((m) => ({ ...m, [key]: !m[key] }))}
            onToggle={() => setShowCommandsPanel(v => !v)}`
);

fs.writeFileSync('src/ui/App.tsx', code);
console.log("Patched App.tsx for Commands");
