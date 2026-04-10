import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """  const openSelectedAsTabs = async (ids: string[]) => {
    const targets = sessions.filter((s) => ids.includes(s.id)).filter((s) => s.host);
    if (targets.length === 0) return;

    const needsVault = targets.some((s) => (s.authType ?? "password") === "password");
    if (needsVault) {
      const ok = await ensureVaultUnlocked();
      if (!ok) return;
    }
    
    for (const t of targets) {
      await openSshTabForSession(t);
    }
  };

  const openSelectedAsMuxRef = useRef(openSelectedAsMux);
  openSelectedAsMuxRef.current = openSelectedAsMux;
  
  const openSelectedAsTabsRef = useRef(openSelectedAsTabs);
  openSelectedAsTabsRef.current = openSelectedAsTabs;

  useEffect(() => {"""

text = re.sub(r'  const openSelectedAsMuxRef = useRef\(openSelectedAsMux\);\n  openSelectedAsMuxRef\.current = openSelectedAsMux;\n\n  useEffect\(\(\) => \{', replacement, text)


replacement2 = """        if (hasCtrlSelection) {
           e.preventDefault();
           e.stopPropagation();
           const ids = Object.keys(ctrlSelectedSessionsRef.current).filter(id => ctrlSelectedSessionsRef.current[id]);
           if (ids.length > 0 && openSelectedAsTabsRef.current) {
              void openSelectedAsTabsRef.current(ids);
           }
           setCtrlSelectedSessions({});
           return;
        }"""

text = re.sub(r'        if \(hasCtrlSelection\) \{\n           e\.preventDefault\(\);\n           e\.stopPropagation\(\);\n           multiSelectedSessionsRef\.current = \{ \.\.\.ctrlSelectedSessionsRef\.current \};\n           if \(openSelectedAsMuxRef\.current\) void openSelectedAsMuxRef\.current\(\);\n           setCtrlSelectedSessions\(\{\}\);\n           setMultiSelectedSessions\(\{\}\);\n           return;\n        \}', replacement2, text)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

