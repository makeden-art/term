import re

with open('src/ui/styles.css', 'r') as f:
    text = f.read()

# Fix workspace grid
text = re.sub(
    r'\.workspace \{\n  position: relative;\n  display: grid;\n  grid-template-columns: 1fr 380px;',
    r'.workspace {\n  position: relative;\n  display: grid;\n  grid-template-columns: 1fr 340px;',
    text
)

# Fix rightDrawer right anchoring
text = re.sub(
    r'\.rightDrawer \{\n  position: absolute;\n  top: 32px;\n  right: 0;',
    r'.rightDrawer {\n  position: absolute;\n  top: 32px;\n  right: 40px;',
    text
)

# Fix rightDockHandles grid column
if 'grid-column: 3;' not in text.split('.rightDockHandles {')[1].split('}')[0]:
    text = text.replace('.rightDockHandles {\n  display: flex;\n  flex-direction: column;\n  justify-content: center;\n  width: 40px;\n  height: 100%;\n  background: linear-gradient(180deg, var(--panel), var(--panel2));\n  border-left: 1px solid var(--border);\n  border-radius: 8px 0 0 8px;\n  overflow: hidden;\n  z-index: 10;\n}', '.rightDockHandles {\n  display: flex;\n  flex-direction: column;\n  justify-content: center;\n  width: 40px;\n  height: 100%;\n  background: linear-gradient(180deg, var(--panel), var(--panel2));\n  border-left: 1px solid var(--border);\n  border-radius: 8px 0 0 8px;\n  overflow: hidden;\n  z-index: 10;\n  grid-column: 3;\n  grid-row: 1;\n}')

with open('src/ui/styles.css', 'w') as f:
    f.write(text)

