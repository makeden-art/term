with open('src/ui/App.tsx', 'r') as f:
    for i, line in enumerate(f.readlines()):
        L = line.strip()
        if L.startswith('<div className={`app') or L.startswith('<div className={`sidebarWrapper') or L.startswith('<main className="main">') or L.startswith('<div className="rightDockHandles">') or L.startswith('<div className="sidebarToggleStripLabel"'):
            print(f"{i}: {L}")
