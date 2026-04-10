import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

replacement = """              if (groupForest.some((n) => n.pathKey === gm.pathKey)) setMultiGroupSelected(gm.pathKey, true);
              else setMultiBranchSelected(gm.pathKey, true);
            }}
          >
            Выбрать несколько
          </button>
          
          {sessions.some(s => s.isTemplate) && (
            <div style={{ marginTop: 8, borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
              <div className="muted" style={{ fontSize: 11, marginBottom: 2 }}>Создать из шаблона:</div>
              {sessions.filter(s => s.isTemplate).map(tmpl => (
                <button
                  key={tmpl.id}
                  className="menuItem"
                  style={{ textAlign: "left", paddingLeft: 8 }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const groupName = pathKeyToStoredGroup(groupMenu.pathKey);
                    const cloned = { ...tmpl, id: crypto.randomUUID(), name: tmpl.name, isTemplate: false, group: groupName };
                    setGroupMenu(null);
                    void addSession(cloned);
                  }}
                >
                  {tmpl.name}
                </button>
              ))}
            </div>
          )}
"""

text = re.sub(r'              if \(groupForest\.some\(\(n\) => n\.pathKey === gm\.pathKey\)\) setMultiGroupSelected\(gm\.pathKey, true\);\n              else setMultiBranchSelected\(gm\.pathKey, true\);\n            \}\}\n          >\n            Выбрать несколько\n          </button>', replacement, text)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

