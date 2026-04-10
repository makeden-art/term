import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

idx = text.find('className={`app')
block = text[idx:]

tags = []

for line in block.split('\n'):
    line = line.strip()
    if line.startswith('<div') or line.startswith('<main') or line.startswith('<aside') or line.startswith('<SftpPanel') or line.startswith('<CommandsPanel'):
        print(line[:80])

