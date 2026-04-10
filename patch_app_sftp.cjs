const fs = require('fs');
let code = fs.readFileSync('src/ui/App.tsx', 'utf8');

code = code.replace(
  '{showSftp ? <SftpPanel session={activeSession} onClose={() => setShowSftp(false)} /> : null}',
  '<SftpPanel session={activeSession} isExpanded={showSftp} onToggle={() => setShowSftp(v => !v)} />'
);

fs.writeFileSync('src/ui/App.tsx', code);
console.log("Patched App.tsx for SFTP");
