import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

# We need everything after `<div className={`app ${sidebar`
idx = text.find('className={`app')
if idx > 0:
    # Just print the next 200 lines to see exactly the structure
    lines = text[idx-50:idx+3500].split('\n')
    for i, l in enumerate(lines):
        if 'className=' in l or '<div' in l or '<SftpPanel' in l or '<CommandsPanel' in l or '<main' in l or '</main>' in l:
            # just print the first 100 chars
            print(f"{i:4d}: {l[:100].strip()}")

