import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const hasCtrlSel = Object.values(ctrlSelectedSessionsRef.current).some(Boolean);
        if (hasCtrlSel) {
          e.preventDefault();
          e.stopPropagation();
          setCtrlSelectedSessions({});
          return;
        }

        e.preventDefault();
        e.stopPropagation();
        cancelMultiMode();
        return;
      }
      const isEnter = e.key === "Enter" || e.key === "NumpadEnter";
      if (isEnter) {
        if (shouldIgnore()) return;
        const hasCtrlSel = Object.values(ctrlSelectedSessionsRef.current).some(Boolean);
        if (hasCtrlSel) {
          e.preventDefault();
          e.stopPropagation();
          const selectedSessionIds = new Set<string>();
          for (const [id, on] of Object.entries(ctrlSelectedSessionsRef.current)) if (on) selectedSessionIds.add(id);
          const list = Array.from(selectedSessionIds)
            .map((id) => sessions.find((x) => x.id === id)!)
            .filter(Boolean);
          if (list.length > 0) void openSshTabsMux(list);
          setCtrlSelectedSessions({});
          return;
        }

        // Свежие maps и колбэк с каждого рендера
"""

text = re.sub(r'\n    const onKeyDown = \(e: KeyboardEvent\) => \{\n      if \(e\.key === "Escape"\) \{\n        e\.preventDefault\(\);\n        e\.stopPropagation\(\);\n        cancelMultiMode\(\);\n        return;\n      \}\n      const isEnter = e\.key === "Enter" \[^;\]+;\n      if \(isEnter\) \{\n        if \(shouldIgnore\(\)\) return;\n        // Свежие maps и колбэк с каждого рендера', replacement, text, flags=re.DOTALL)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

