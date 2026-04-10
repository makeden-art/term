import re

with open('electron/main.cjs', 'r') as f:
    text = f.read()

text = text.replace("readConfig()", "readConfigFile()")

with open('electron/main.cjs', 'w') as f:
    f.write(text)

