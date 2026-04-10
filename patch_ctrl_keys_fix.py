import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """  }, [multiMode]);

  // Global enter/escape for Ctrl+Selected sessions
  const openCtrlSelectedAsMuxRef = useRef(async () => {});
  useEffect(() => {
    openCtrlSelectedAsMuxRef.current = async () => {
      const selectedSessionIds = new Set<string>();
      for (const [id, on] of Object.entries(ctrlSelectedSessionsRef.current)) if (on) selectedSessionIds.add(id);
      
      const targets = sessions.filter((s) => selectedSessionIds.has(s.id)).filter((s) => s.host);
      if (targets.length === 0) return;

      const needsVault = targets.some((s) => (s.authType ?? "password") === "password");
      if (needsVault) {
        // we can cheat, ensureVaultUnlocked is in the scope of App.tsx but maybe not this useEffect?
        // Wait, ensureVaultUnlocked is declared later or earlier?
        // Actually we can just do what openSelectedAsMux does.
        // Wait, why don't I just put the logic in a normal function outside useEffect, wrap it in useCallback?
        // Let's just merge ctrlSelectedSessions into multiSelectedSessions and call the Ref!
      }
    };
  }, [sessions]);
"""
