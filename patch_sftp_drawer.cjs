const fs = require('fs');

let code = fs.readFileSync('src/ui/SftpPanel.tsx', 'utf-8');

code = code.replace(
  'export function SftpPanel({ session, onClose }: { session: Session | null; onClose?: () => void }) {',
  'export function SftpPanel({ session, open, onClose }: { session: Session | null; open: boolean; onClose?: () => void }) {'
);

code = code.replace(
  '<div className="sftp">',
  '<div className={`leftDrawer sftp ${open ? "open" : ""}`} aria-hidden={!open}>'
);

fs.writeFileSync('src/ui/SftpPanel.tsx', code);
console.log("Patched SftpPanel.tsx");
