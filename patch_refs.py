import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

text = text.replace(
    '  const multiSelectedSessionsRef = useRef(multiSelectedSessions);',
    '  const multiSelectedSessionsRef = useRef(multiSelectedSessions);\n  const ctrlSelectedSessionsRef = useRef(ctrlSelectedSessions);'
)

text = text.replace(
    '  multiSelectedSessionsRef.current = multiSelectedSessions;',
    '  multiSelectedSessionsRef.current = multiSelectedSessions;\n  ctrlSelectedSessionsRef.current = ctrlSelectedSessions;'
)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

