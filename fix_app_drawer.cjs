const fs = require('fs');

let code = fs.readFileSync('src/ui/App.tsx', 'utf-8');

// The panels are currently right before <SessionSettings.
// Let's remove them from there.
const sftpRe = /\{\s*showSftp \?\s*<SftpPanel[^>]+>\s*:\s*null\s*\}/m;
const sftpUncond = /<SftpPanel[^>]+>/m; 

// CommandsPanel spans multiple lines
const commandsRe = /<CommandsPanel[\s\S]*?onDelete(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}\s*\/>/m;

let sftpCode = '';
let sftpMatch = code.match(sftpRe) || code.match(sftpUncond);
if (sftpMatch) {
  sftpCode = sftpMatch[0];
  code = code.replace(sftpCode, '');
}

let cmdsCode = '';
let cmdsMatch = code.match(commandsRe);
if (cmdsMatch) {
  cmdsCode = cmdsMatch[0];
  code = code.replace(cmdsCode, '');
}

// Convert Sftp conditional to unconditional if it was conditional
if (sftpCode.startsWith('{')) {
  // It was conditionally rendered, rewrite it
  sftpCode = '<SftpPanel session={activeSession} open={showSftp} onClose={() => setShowSftp(false)} />';
}

// Insert them after <div className="leftDockHandles"> ... </div>
const handlesEndTarget = '      </div>\n      <aside';
const insertIdx = code.indexOf(handlesEndTarget);

if (insertIdx !== -1) {
  const insertStr = '      </div>\n      ' + sftpCode + '\n      ' + cmdsCode + '\n      <aside';
  code = code.replace(handlesEndTarget, insertStr);
}

fs.writeFileSync('src/ui/App.tsx', code);
console.log("Moved panels in App.tsx");

