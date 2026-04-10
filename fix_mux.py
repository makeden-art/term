import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """  const openSelectedAsMux = async () => {
    const selectedSessionIds = new Set<string>();
    for (const [id, on] of Object.entries(multiSelectedSessionsRef.current)) if (on) selectedSessionIds.add(id);
    for (const [g, on] of Object.entries(multiSelectedGroupsRef.current)) {
      if (!on) continue;
      const node = findNodeInForest(groupForest, g);
      if (node) for (const id of collectIdsUnderNode(node)) selectedSessionIds.add(id);
    }
    for (const [pk, on] of Object.entries(multiSelectedBranchesRef.current)) {
      if (!on) continue;
      const node = findNodeInForest(groupForest, pk);"""

text = re.sub(r'  const openSelectedAsMux = async \(\) => \{\n    const selectedSessionIds = new Set<string>\(\);\n    for \(const \[id, on\] of Object\.entries\(multiSelectedSessions\)\) if \(on\) selectedSessionIds\.add\(id\);\n    for \(const \[g, on\] of Object\.entries\(multiSelectedGroups\)\) \{\n      if \(\!on\) continue;\n      const node = findNodeInForest\(groupForest, g\);\n      if \(node\) for \(const id of collectIdsUnderNode\(node\)\) selectedSessionIds\.add\(id\);\n    \}\n    for \(const \[pk, on\] of Object\.entries\(multiSelectedBranches\)\) \{\n      if \(\!on\) continue;\n      const node = findNodeInForest\(groupForest, pk\);', replacement, text)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

