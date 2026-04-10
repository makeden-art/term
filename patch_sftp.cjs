const fs = require('fs');
let code = fs.readFileSync('src/ui/SftpPanel.tsx', 'utf8');

// Update Props
code = code.replace(
  'export function SftpPanel({ session, onClose }: { session: Session | null; onClose?: () => void }) {',
  'export function SftpPanel({ session, isExpanded, onToggle }: { session: Session | null; isExpanded: boolean; onToggle: () => void }) {'
);

const oldHeader = `<div className="sftpHeader">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div className="muted" style={{ fontSize: 12 }}>
            SFTP
          </div>
          {onClose ? (
            <button className="iconBtn" title="Закрыть SFTP" aria-label="Закрыть SFTP" onClick={onClose}>
              <span className="icon">×</span>
            </button>
          ) : null}
        </div>`;

const newHeader = `<div className="sftpHeader" style={{ cursor: "pointer", userSelect: "none", marginBottom: isExpanded ? 8 : 0 }} onClick={onToggle}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div className="muted" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6, color: isExpanded ? "var(--muted)" : "rgba(255,255,255,0.7)" }}>
            <span style={{ fontSize: 14 }}>{isExpanded ? "▾" : "▴"}</span> SFTP
          </div>
        </div>
      </div>
      {isExpanded && (
        <>
          <div className="sftpHeader" style={{ marginTop: 8 }}>`;

code = code.replace(oldHeader, newHeader);

const oldRoot = `<div className="sftp">`;
const newRoot = `<div className="card sftp" style={!isExpanded ? { height: "auto", display: "block", padding: "6px 10px", paddingBottom: "7px", minHeight: 0 } : undefined}>`;
code = code.replace(oldRoot, newRoot);

code = code.replace(
  `        </span>
      </div>
    </div>`,
  `        </span>
      </div>
        </>
      )}
    </div>`
);

fs.writeFileSync('src/ui/SftpPanel.tsx', code);
console.log("Patched SFTP");
