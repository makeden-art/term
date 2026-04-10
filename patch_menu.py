import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

menu_search = r'<button\n\s+className="btn secondary"\n\s+style=\{\{ width: "100%", marginBottom: 6 \}\}\n\s+onClick=\{\(e\) => \{\n\s+e\.preventDefault\(\);\n\s+e\.stopPropagation\(\);\n\s+const sid = sessionMenu\.sessionId;\n\s+setSessionMenu\(null\);\n\s+duplicateSession\(sid\);\n\s+\}\}\n\s+>\n\s+Копировать\n\s+<\/button>'

menu_repl = """{multiMode ? (
            <>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSessionMenu(null);
                  const sids = Object.keys(multiSelectedSessions).filter(x => multiSelectedSessions[x]);
                  if (sids.length > 0) void openSelectedAsTabs(sids);
                }}
              >
                Открыть выделенные
              </button>
              <button
                className="btn secondary"
                style={{ width: "100%", marginBottom: 6 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSessionMenu(null);
                  const sids = Object.keys(multiSelectedSessions).filter(x => multiSelectedSessions[x]);
                  if (sids.length > 0) void openSelectedAsMux(sids);
                }}
              >
                Объединенный режим
              </button>
            </>
          ) : (
            <button
              className="btn secondary"
              style={{ width: "100%", marginBottom: 6 }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const sid = sessionMenu.sessionId;
                setSessionMenu(null);
                duplicateSession(sid);
              }}
            >
              Копировать
            </button>
          )}"""

text = re.sub(menu_search, menu_repl, text)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

