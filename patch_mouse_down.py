import re

with open('src/ui/SessionSidebarTree.tsx', 'r') as f:
    text = f.read()

# For sessionRowFull
replacement_row = """      onClick={!isCtrlSelected ? () => p.setActiveSessionId(s.id) : undefined}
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
            if (next[s.id]) delete next[s.id];
            else next[s.id] = true;
            return next;
          });
          return;
        }
      }}"""

text = re.sub(r'      onClick=\{handleRowClick\}\n      onMouseDown=\{\(e\) => \{\n        if \(e\.button === 2\) \{\n          e\.preventDefault\(\);\n          e\.stopPropagation\(\);\n        \}\n      \}\}', replacement_row, text)

# For miniSessionBtn
replacement_mini = """      onClick={!isCtrlSelected ? () => p.setActiveSessionId(s.id) : undefined}
      onDoubleClick={() => void p.openSshTabForSession(s)}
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
            if (next[s.id]) delete next[s.id];
            else next[s.id] = true;
            return next;
          });
          return;
        }
      }}"""

text = re.sub(r'      onClick=\{handleBtnClick\}\n      onDoubleClick=\{\(\) => void p\.openSshTabForSession\(s\)\}\n      onMouseDown=\{\(e\) => \{\n        if \(e\.button === 2\) \{\n          e\.preventDefault\(\);\n          e\.stopPropagation\(\);\n        \}\n      \}\}', replacement_mini, text)


with open('src/ui/SessionSidebarTree.tsx', 'w') as f:
    f.write(text)

