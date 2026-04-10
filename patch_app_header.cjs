const fs = require('fs');

let content = fs.readFileSync('src/ui/App.tsx', 'utf-8');

const target = `        {activeSession ? (
          <SessionSettings 
            isExpanded={showSessionSettings}
            onToggle={() => setShowSessionSettings(v => !v)}
            activeSession={activeSession!}`;

const from = `        {activeSession && showSessionSettings ? (
          <SessionSettings 
            activeSession={activeSession!}`;

content = content.replace(from, target);
fs.writeFileSync('src/ui/App.tsx', content);
console.log("Patched App.tsx");
