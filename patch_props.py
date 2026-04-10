import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """      collapsedBranches,
      setCollapsedBranches,
      moveSessionToGroupPath,
      moveSessionsToGroupPath
    }),
    [
      sessions,
      groupForest,
      activeSessionId,
      openSshTabForSession,
      setSessionTmuxEnabled,
      transferMode,
      multiMode,
      transferSelectedGroups,
      transferSelectedSessions,
      multiSelectedGroups,
      multiSelectedSessions,
      ctrlSelectedSessions,
      transferSelectedBranches,
      multiSelectedBranches,
      collapsedGroups,
      collapsedBranches,
      moveSessionToGroupPath,
      moveSessionsToGroupPath
    ]"""

# Update both the object payload and the dependency array!
text = re.sub(r'      collapsedBranches,\n      setCollapsedBranches,\n      moveSessionToGroupPath\n    \}\),\n    \[\n      sessions,\n      groupForest,\n      activeSessionId,\n      openSshTabForSession,\n      setSessionTmuxEnabled,\n      transferMode,\n      multiMode,\n      transferSelectedGroups,\n      transferSelectedSessions,\n      multiSelectedGroups,\n      multiSelectedSessions,\n      ctrlSelectedSessions,\n      transferSelectedBranches,\n      multiSelectedBranches,\n      collapsedGroups,\n      collapsedBranches,\n      moveSessionToGroupPath\n    \]', replacement, text, flags=re.DOTALL)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

