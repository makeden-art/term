import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """    const onKeyDown = (e: KeyboardEvent) => {
      console.log("CtrlSelectedSessions onKeyDown hit:", e.key, "hasCtrl:", hasCtrl);
      if (e.key === "Escape") {
        console.log("Escape matched!");
        e.preventDefault();
        e.stopPropagation();
        setCtrlSelectedSessions({});
        return;
      }
      const isEnter = e.key === "Enter" || e.key === "NumpadEnter";
      if (isEnter) {
        console.log("Enter matched! shouldIgnore:", shouldIgnore());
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
"""
text = re.sub(r'    const onKeyDown = \(e: KeyboardEvent\) => \{\n      if \(e\.key === "Escape"\) \{\n        e\.preventDefault\(\);\n        e\.stopPropagation\(\);\n        setCtrlSelectedSessions\(\{\}\);\n        return;\n      \}\n      const isEnter = e\.key === "Enter" \|\| e\.key === "NumpadEnter";\n      if \(isEnter\) \{\n        if \(shouldIgnore\(\)\) return;\n        e\.preventDefault\(\);\n        e\.stopPropagation\(\);\n        multiSelectedSessionsRef\.current = \{ \.\.\.ctrlSelectedSessionsRef\.current \};\n        if \(openSelectedAsMuxRef\.current\) \{\n           void openSelectedAsMuxRef\.current\(\);\n        \}\n        setCtrlSelectedSessions\(\{\}\);\n        setMultiSelectedSessions\(\{\}\);\n      \}\n    \};', replacement, text, flags=re.DOTALL)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

