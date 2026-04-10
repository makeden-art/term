const fs = require('fs');
let txt = fs.readFileSync('electron/main.cjs', 'utf8');
txt = txt.replace(
  /ptyAuto\.set\(id, st\);\n\s*st\.pwBuf = "";\n\n\s*const pw = getCredPassword/g,
  `ptyAuto.set(id, st);
          } else {
            st.currentUserHost = userHost;
            st.awaitingPw = true;
            st.pwBuf = "";

            const pw = getCredPassword`
);
fs.writeFileSync('electron/main.cjs', txt);
