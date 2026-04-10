const fs = require('fs');
let code = fs.readFileSync('src/ui/App.tsx', 'utf-8');

const regex = /<div\s+className="sidebarFooterIconRow"[\s\S]*?<\/div>\n\s*<\/div>/m;
code = code.replace(regex, '</div>');

fs.writeFileSync('src/ui/App.tsx', code);
console.log("Patched App.tsx sidebar footer");
