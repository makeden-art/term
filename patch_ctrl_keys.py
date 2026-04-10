import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """  }, [multiMode]);

  // Global enter/escape for Ctrl+Selected sessions
  const openCtrlSelectedAsMuxRef = useRef(async () => {});
  useEffect(() => {
    openCtrlSelectedAsMuxRef.current = async () => {
      const selectedSessionIds = new Set<string>();
      for (const [id, on] of Object.entries(ctrlSelectedSessionsRef.current)) if (on) selectedSessionIds.add(id);
      const list = Array.from(selectedSessionIds)
        .map((id) => sessions.find((x) => x.id === id)!)
        .filter(Boolean);
      if (list.length > 0) void openSshTabsMux(list);
      setCtrlSelectedSessions({});
    };
  }, [sessions]);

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
        void openCtrlSelectedAsMuxRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [ctrlSelectedSessions]);

  const doExportSelected = async () => {"""

text = re.sub(r'  \}, \[multiMode\]\);\n\n  const doExportSelected = async \(\) => \{', replacement, text)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

