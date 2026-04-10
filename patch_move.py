import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """
  const moveSessionsToGroupPath = useCallback(
    (sessionIds: string[], targetPathKey: string) => {
      const stored = pathKeyToStoredGroup(targetPathKey);
      let changed = false;
      const next = sessions.map((sess) => {
        if (!sessionIds.includes(sess.id)) return sess;
        if (sessionPathKey(sess) === targetPathKey) return sess;
        changed = true;
        const u = { ...sess, group: stored } as Session;
        delete (u as any).subgroup;
        return u;
      });
      if (!changed) return;
      const nextGroups = stored && !groups.includes(stored) ? [stored, ...groups] : groups;
      void persist(next, nextGroups);
    },
    [sessions, groups]
  );
  
  const moveSessionToGroupPath = useCallback(
"""

text = re.sub(r'  const moveSessionToGroupPath = useCallback\(', replacement, text)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

