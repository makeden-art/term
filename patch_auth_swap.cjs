const fs = require('fs');
let code = fs.readFileSync('src/ui/SessionSettings.tsx', 'utf8');

// 1. Fix targetMode calculation
code = code.replace(
  'const targetMode = activeSession.identityFile ? "key" : "password";',
  'const targetMode = activeSession.authType === "privateKey" ? "key" : "password";'
);

// 2. Fix targetMode onChange (line ~280 in memory, but let's replace the onChange string precisely)
// Note: We need to replace the inner onChange block for targetMode.
code = code.replace(
  /onChange=\{\(e\) => \{\s*const v = e\.target\.value;\s*updateActive\(\{ identityFile: v === "password" \? undefined : activeSession\.identityFile \|\| identityOptions\[0\]\?\.path \}\);\s*\}\}/g,
  `onChange={(e) => {
                  const v = e.target.value;
                  updateActive({ 
                    authType: v === "key" ? "privateKey" : "password",
                    // Also attempt to set the first identity file if missing
                    identityFile: v === "password" ? undefined : (activeSession.identityFile || identityOptions[0]?.path) 
                  });
                }}`
);

// 3. Fix Jump mode calculation
code = code.replace(
  'const authMode = jump.identityFile ? "key" : "password";',
  'const authMode = jump.authType === "key" ? "key" : "password";'
);

code = code.replace(
  /const arr = \[\.\.\.activeSession\.jumpProxies!\];\s*if \(v === "password"\) delete arr\[i\]\.identityFile;\s*else arr\[i\]\.identityFile = identityOptions\[0\]\?\.path \|\| "";\s*updateActive\(\{ jumpProxies: arr \}\);/g,
  `const arr = [...activeSession.jumpProxies!];
                  arr[i].authType = v;
                  if (v === "password") delete arr[i].identityFile;
                  else arr[i].identityFile = arr[i].identityFile || identityOptions[0]?.path || "";
                  updateActive({ jumpProxies: arr });`
);

fs.writeFileSync('src/ui/SessionSettings.tsx', code);
console.log("Patched auth types");
