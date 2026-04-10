import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """      collapsedBranches,
      setCollapsedBranches,
      moveSessionToGroupPath,
      moveSessionsToGroupPath
    }),"""
text = re.sub(r'      collapsedBranches,\n      setCollapsedBranches,\n      moveSessionToGroupPath\n    \}\),', replacement, text)

replacement2 = """      collapsedGroups,
      collapsedBranches,
      moveSessionToGroupPath,
      moveSessionsToGroupPath
    ]"""
text = re.sub(r'      collapsedGroups,\n      collapsedBranches,\n      moveSessionToGroupPath\n    \]', replacement2, text)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

