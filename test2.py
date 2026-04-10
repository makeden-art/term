import re

with open('src/ui/styles.css', 'r') as f:
    css = f.read()

def get_pos(cls):
    match = re.search(r'\.' + cls + r'\s*\{[^}]*position\s*:\s*(absolute|fixed|relative|sticky)', css)
    if match: return match.group(1)
    return "static"

for cls in ["toast", "topMenuBar", "topHoverExit", "modalOverlay", "sidebarWrapper", "main", "rightDockHandles", "rightDrawer"]:
    print(f"{cls}: {get_pos(cls)}")
