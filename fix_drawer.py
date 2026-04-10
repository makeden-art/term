import re

with open('src/ui/styles.css', 'r') as f:
    text = f.read()

text = re.sub(
    r'\.rightDrawer \{\n  position: absolute;\n  top: 32px;\n  right: 40px;\n  bottom: 0;\n  width: min\(340px, 92vw\);\n  z-index: 11; /\* перекрывает контент \*/\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n  padding: 10px;\n  background: linear-gradient\(180deg, var\(--panel\), var\(--panel2\)\);\n  border-left: 1px solid var\(--border\);\n  box-shadow: -10px 0 36px rgba\(0, 0, 0, 0\.4\);\n  transform: translateX\(100%\);',
    r'.rightDrawer {\n  position: absolute;\n  top: 32px;\n  right: 40px;\n  bottom: 0;\n  width: min(340px, 92vw);\n  z-index: 11; /* перекрывает контент */\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n  padding: 10px;\n  background: linear-gradient(180deg, var(--panel), var(--panel2));\n  border-left: 1px solid var(--border);\n  box-shadow: -10px 0 36px rgba(0, 0, 0, 0.4);\n  transform: translateX(calc(100% + 40px));',
    text
)

with open('src/ui/styles.css', 'w') as f:
    f.write(text)

