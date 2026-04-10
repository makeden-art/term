import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

# we want to see the sequence of main components in App's return
match = re.search(r'return \(\s*<div className=\{`app \$\{sidebarCollapsed \? "sidebarCollapsed" : ""\}`\}>\s*(.*?)\s*</div>\s*\);\s*\}', text, re.DOTALL)
if match:
    body = match.group(1)
    
    # Just print the first 60 chars of each tag that is a direct child
    depth = 0
    for line in body.split('\n'):
        l = line.strip()
        if not l: continue
        
        # very dirty, just looking for common tags at assumed indent
        if line.startswith('      <') and not line.startswith('        <'):
            print(l[:80])

