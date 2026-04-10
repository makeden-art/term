import sys

with open('src/ui/App.tsx', 'r') as f:
    lines = f.readlines()

out = []
extracted = []

extractting = False
main_idx = -1

for idx, line in enumerate(lines):
    if line.strip() == '<div className="rightDockHandles">':
        extractting = True
        
    if extractting:
        extracted.append(line)
        if line.strip() == '/>':
            # end of CommandsPanel
            if "onDelete=" in lines[idx-1]:
                extractting = False
                continue
    else:
        out.append(line)
        if line.strip() == '</main>':
            # insert here
            main_idx = len(out)

# insert extracted back right after </main>
out = out[:main_idx] + extracted + out[main_idx:]

with open('src/ui/App.tsx', 'w') as f:
    f.writelines(out)

