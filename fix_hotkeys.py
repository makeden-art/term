import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """  useEffect(() => {
    const shouldIgnore = () => {
      const el = document.activeElement;
      if (!el) return false;
      if (el.closest(".terminalHost")) return false;
      const tag = String(el.tagName || "").toUpperCase();
      if (tag === "TEXTAREA" || tag === "SELECT") return true;
      if (tag === "INPUT") {
        const t = String((el as HTMLInputElement).type || "text").toLowerCase();
        if (t === "checkbox" || t === "radio" || t === "button" || t === "submit" || t === "reset" || t === "file")
          return false;
        return true;
      }
      if ((el as HTMLElement).isContentEditable) return true;
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // 1. Check for Ctrl+Shift+T restore
      const key = String(e.key || "").toLowerCase();
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === "t") {
         e.preventDefault();
         void restoreClosedTab();
         return;
      }

      const hasCtrlSelection = Object.values(ctrlSelectedSessionsRef.current).some(Boolean);
      
      // 2. Escape cancels multiMode AND ctrlSelected
      if (e.key === "Escape") {
        if (hasCtrlSelection) {
           e.preventDefault();
           e.stopPropagation();
           setCtrlSelectedSessions({});
           return;
        }
        if (multiMode) {
           e.preventDefault();
           e.stopPropagation();
           cancelMultiMode();
           return;
        }
      }

      // 3. Enter opens mux for multiMode OR ctrlSelected
      const isEnter = e.key === "Enter" || e.key === "NumpadEnter";
      if (isEnter) {
        if (shouldIgnore()) return;
        
        if (hasCtrlSelection) {
           e.preventDefault();
           e.stopPropagation();
           multiSelectedSessionsRef.current = { ...ctrlSelectedSessionsRef.current };
           if (openSelectedAsMuxRef.current) void openSelectedAsMuxRef.current();
           setCtrlSelectedSessions({});
           setMultiSelectedSessions({});
           return;
        }

        if (multiMode) {
           const hasMultiSel =
             Object.values(multiSelectedSessionsRef.current).some(Boolean) ||
             Object.values(multiSelectedGroupsRef.current).some(Boolean) ||
             Object.values(multiSelectedBranchesRef.current).some(Boolean);
           if (!hasMultiSel) return;
           e.preventDefault();
           e.stopPropagation();
           if (openSelectedAsMuxRef.current) void openSelectedAsMuxRef.current();
           return;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [multiMode, sessions]);
"""

# Try removing the old overlapping hooks
# Remove the old restore tab hook
text = re.sub(r'  useEffect\(\(\) => \{\n    const onKeyDown = \(e: KeyboardEvent\) => \{\n      const key = String\(e\.key \|\| ""\)\.toLowerCase\(\);\n      const isRestore = \(e\.ctrlKey \|\| e\.metaKey\) && e\.shiftKey && key === "t";\n      if \(\!isRestore\) return;\n      e\.preventDefault\(\);\n      void restoreClosedTab\(\);\n    \};\n    window\.addEventListener\("keydown", onKeyDown\);\n    return \(\) => window\.removeEventListener\("keydown", onKeyDown\);\n    // eslint-disable-next-line react-hooks/exhaustive-deps\n  \}, \[sessions\]\);', '', text, flags=re.DOTALL)

# Remove the old multiMode and ctrl selected hooks
text = re.sub(r'  useEffect\(\(\) => \{\n    if \(\!multiMode\) return;\n    const shouldIgnore = \(\) => \{.+?\}, \[ctrlSelectedSessions\]\);', replacement, text, flags=re.DOTALL)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

