import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """  }, [multiMode]);

  useEffect(() => {
    const hasCtrl = Object.values(ctrlSelectedSessions).some(Boolean);
    if (!hasCtrl) return;
    
    const shouldIgnore = () => {
      const el = document.activeElement;
      if (!el) return false;
      if (el.closest(".terminalHost")) return false;
      const tag = String(el.tagName || "").toUpperCase();
      if (tag === "TEXTAREA" || tag === "SELECT") return true;
      if (tag === "INPUT") {
        const t = String((el as HTMLInputElement).type || "text").toLowerCase();
        if (t === "checkbox" || t === "radio" || t === "button" || t === "submit" || t === "reset" || t === "file") return false;
        return true;
      }
      if ((el as HTMLElement).isContentEditable) return true;
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setCtrlSelectedSessions({});
        return;
      }
      const isEnter = e.key === "Enter" || e.key === "NumpadEnter";
      if (isEnter) {
        if (shouldIgnore()) return;
        e.preventDefault();
        e.stopPropagation();
        multiSelectedSessionsRef.current = { ...ctrlSelectedSessionsRef.current };
        if (openSelectedAsMuxRef.current) {
           void openSelectedAsMuxRef.current();
        }
        setCtrlSelectedSessions({});
        setMultiSelectedSessions({});
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [ctrlSelectedSessions]);

  const doExportSelected = async () => {"""

text = re.sub(r'  \}, \[multiMode\]\);\n\n  // Global enter/escape for Ctrl\+Selected sessions\n  const openCtrlSelectedAsMuxRef = useRef\(async \(\) => \{\}\);\n  useEffect\(\(\) => \{\n    openCtrlSelectedAsMuxRef\.current = async \(\) => \{\n      const selectedSessionIds = new Set<string>\(\);\n      for \(const \[id, on\] of Object\.entries\(ctrlSelectedSessionsRef\.current\)\) if \(on\) selectedSessionIds\.add\(id\);\n      const list = Array\.from\(selectedSessionIds\)\n        \.map\(\(id\) => sessions\.find\(\(x\) => x\.id === id\)!\)\n        \.filter\(Boolean\);\n      if \(list\.length > 0\) void openSshTabsMux\(list\);\n      setCtrlSelectedSessions\(\{\}\);\n    \};\n  \}, \[sessions\]\);\n\n  useEffect\(\(\) => \{\n    const hasCtrl = Object\.values\(ctrlSelectedSessions\)\.some\(Boolean\);\n    if \(!hasCtrl\) return;\n    \n    const shouldIgnore = \(\) => \{\n      const el = document\.activeElement;\n      if \(!el\) return false;\n      if \(el\.closest\("\.terminalHost"\)\) return false;\n      const tag = String\(el\.tagName \|\| ""\)\.toUpperCase\(\);\n      if \(tag === "TEXTAREA" \|\| tag === "SELECT"\) return true;\n      if \(tag === "INPUT"\) \{\n        const t = String\(\(el as HTMLInputElement\)\.type \|\| "text"\)\.toLowerCase\(\);\n        if \(t === "checkbox" \|\| t === "radio" \|\| t === "button" \|\| t === "submit" \|\| t === "reset" \|\| t === "file"\) return false;\n        return true;\n      \}\n      if \(\(el as HTMLElement\)\.isContentEditable\) return true;\n      return false;\n    \};\n\n    const onKeyDown = \(e: KeyboardEvent\) => \{\n      if \(e\.key === "Escape"\) \{\n        e\.preventDefault\(\);\n        e\.stopPropagation\(\);\n        setCtrlSelectedSessions\(\{\}\);\n        return;\n      \}\n      const isEnter = e\.key === "Enter" \|\| e\.key === "NumpadEnter";\n      if \(isEnter\) \{\n        if \(shouldIgnore\(\)\) return;\n        e\.preventDefault\(\);\n        e\.stopPropagation\(\);\n        void openCtrlSelectedAsMuxRef\.current\(\);\n      \}\n    \};\n    window\.addEventListener\("keydown", onKeyDown, true\);\n    return \(\) => window\.removeEventListener\("keydown", onKeyDown, true\);\n  \}, \[ctrlSelectedSessions\]\);\n\n  const doExportSelected = async \(\) => \{', replacement, text, flags=re.DOTALL)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

