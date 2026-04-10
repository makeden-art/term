import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

# 1. State definition
text = text.replace(
    '  const [multiSelectedSessions, setMultiSelectedSessions] = useState<Record<string, boolean>>({});',
    '  const [multiSelectedSessions, setMultiSelectedSessions] = useState<Record<string, boolean>>({});\n  const [ctrlSelectedSessions, setCtrlSelectedSessions] = useState<Record<string, boolean>>({});'
)

# 2. Add moveSessionsToGroupPath to sidebarProps
text = text.replace(
    '    moveSessionToGroupPath,\n',
    '    moveSessionToGroupPath,\n    moveSessionsToGroupPath,\n'
)

# 3. Add ctrlSelectedSessions to sidebarProps
text = text.replace(
    '    setMultiSelectedSessions\n',
    '    setMultiSelectedSessions,\n    ctrlSelectedSessions,\n    setCtrlSelectedSessions\n'
)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

