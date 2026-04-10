const fs = require('fs');

let content = fs.readFileSync('src/ui/App.tsx', 'utf-8');

// 1. Add import
if (!content.includes('import { SessionSettings }')) {
  // Find last import
  const lastImportIdx = content.lastIndexOf('import ');
  const endOfLastImport = content.indexOf('\n', lastImportIdx);
  if (endOfLastImport > 0) {
    content = content.substring(0, endOfLastImport + 1) + 
              'import { SessionSettings } from "./SessionSettings";\n' + 
              content.substring(endOfLastImport + 1);
  }
}

// 2. Wrap replacement
const from = `<div ref={sessionSettingsRef} className="card sessionSettings">`;
const to = `          </div>
        ) : null}
      </main>
    </div>
  );
}`;

const i1 = content.indexOf(from);
const i2 = content.lastIndexOf(to);

if (i1 > 0 && i2 > i1) {
  const replacement = `<SessionSettings 
            activeSession={activeSession!}
            updateActive={updateActive}
            groups={groups}
            vaultUnlocked={vaultUnlocked}
            targetUserHost={targetUserHost}
            effectiveTmuxName={effectiveTmuxName}
            setToast={setToast}
            identityCandidates={identityCandidates}
            chooseIdentity={chooseIdentity}
            sessionSettingsRef={sessionSettingsRef}
          />
`;
  content = content.substring(0, i1) + replacement + content.substring(i2);
  fs.writeFileSync('src/ui/App.tsx', content);
  console.log("Patched App.tsx");
} else {
  console.log("Offsets not found", i1, i2);
}
