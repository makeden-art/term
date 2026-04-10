const fs = require('fs');

let code = fs.readFileSync('src/ui/App.tsx', 'utf-8');

// Find the block of code starting with SftpPanel and ending with the end of CommandsPanel
const sftpAndCommandsRegex = /(<SftpPanel[\s\S]*?CommandsPanel[\s\S]*?\/>)\n\s*<\/div>/m;
const match = code.match(sftpAndCommandsRegex);

if (match) {
  const extracted = match[1];
  // Remove from inside the div
  code = code.replace(sftpAndCommandsRegex, '</div>\n        ' + extracted);
} else {
  console.log("Not found");
}

fs.writeFileSync('src/ui/App.tsx', code);
console.log("Moved panels outside row div");
