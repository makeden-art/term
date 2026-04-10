const fs = require('fs');

let content = fs.readFileSync('src/ui/SessionSettings.tsx', 'utf-8');

// The block starts with `<div className="card" style={{ marginTop: 10, padding: 10, borderColor: "rgba(255,255,255,0.05)" }}>`
// We have three such blocks after the first one "Target Connection"
// The first target connection ends at line ~100
// Then "Jump-цепочка", then "Проброс портов", then "Primary Target Auth".
// Let's use robust ast or regex. Actually, we can split by `<div className="card" style={{ marginTop: 10, padding: 10, borderColor: "rgba(255,255,255,0.05)" }}>`

const divider = '<div className="card" style={{ marginTop: 10, padding: 10, borderColor: "rgba(255,255,255,0.05)" }}>';
const parts = content.split(divider);

// parts[0] = Header + Название + Группа
// parts[1] = Target Connection
// parts[2] = Jump-цепочка
// parts[3] = Проброс портов
// parts[4] = Primary Target Auth + closing tags

if (parts.length === 5) {
  const jumpChain = parts[2];
  const localFw = parts[3];
  
  // parts[4] ends with `    </div>\n  );\n}\n`
  // We must decouple the closing tags from parts[4]
  let p4 = parts[4];
  const closingTags = `    </div>\n  );\n}`;
  p4 = p4.replace(closingTags, '');
  
  // Now rebuild:
  // 0 -> 1 -> Primary Target Auth -> Jump -> Local FW -> closing
  const newContent = parts[0] + 
                     divider + parts[1] + 
                     divider + p4 +
                     divider + jumpChain +
                     divider + localFw +
                     closingTags + "\n";
                     
  fs.writeFileSync('src/ui/SessionSettings.tsx', newContent);
  console.log("Blocks reordered successfully");
} else {
  console.log("Expected 5 blocks, found " + parts.length);
}
