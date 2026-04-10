const fs = require('fs');

let code = fs.readFileSync('src/ui/App.tsx', 'utf-8');

// The panels are currently right before <SessionSettings.
// Let's remove them from there.
const toRemove = /<SftpPanel[\s\S]*?CommandsPanel[\s\S]*?\/>\n*/m;
const match = code.match(toRemove);
if (match) {
  code = code.replace(match[0], '');
  // Insert inside the row div right after `          </div>` (which is the terminalArea)
  const target = '          </div>\n';
  const insertPos = code.indexOf(target, code.indexOf('terminalSlot'));
  if (insertPos !== -1) {
     const before = code.substring(0, insertPos + target.length);
     const after = code.substring(insertPos + target.length);
     code = before + match[0] + after;
  }
}

fs.writeFileSync('src/ui/App.tsx', code);
console.log("Reverted App.tsx position");
