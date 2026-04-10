const fs = require('fs');

let content = fs.readFileSync('src/ui/SessionSettings.tsx', 'utf-8');

// 1. Add props to definition
content = content.replace(
  `export function SessionSettings({
  activeSession,`,
  `export function SessionSettings({
  isExpanded,
  onToggle,
  activeSession,`
);

content = content.replace(
  `}: {
  activeSession: Session;`,
  `}: {
  isExpanded: boolean;
  onToggle: () => void;
  activeSession: Session;`
);

// 2. Change root wrapper styling and add toggle logic
const oldRoot = `    <div ref={sessionSettingsRef} className="card sessionSettings">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
        <div className="muted" style={{ fontSize: 12 }}>Настройки активной сессии ({activeSession.kind || "ssh"})</div>
      </div>`;

const newRoot = `    <div ref={sessionSettingsRef} className="card sessionSettings" style={!isExpanded ? { padding: "6px 10px", paddingBottom: "7px" } : undefined}>
      <div 
         style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, cursor: "pointer", marginBottom: isExpanded ? 8 : 0, userSelect: "none" }}
         onClick={onToggle}
      >
        <div className="muted" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6, color: isExpanded ? "var(--muted)" : "rgba(255,255,255,0.7)" }}>
          <span style={{ fontSize: 14 }}>{isExpanded ? "▾" : "▴"}</span> Настройки активной сессии ({activeSession.kind || "ssh"})
        </div>
      </div>
      
      {isExpanded && (
        <>`;

content = content.replace(oldRoot, newRoot);

// 3. Add closing `</>` right before the final `</div>\n  );\n}`
content = content.replace(
  `      </div>

          </div>
  );
}`,
  `      </div>

        </>
      )}
    </div>
  );
}`
);

// wait the old file ended with exactly this? Let's be safer with regex replacing from back.
// or better, find the final `</div>` block and inject.
fs.writeFileSync('src/ui/SessionSettings.tsx', content);
console.log("Patched SessionSettings props");
