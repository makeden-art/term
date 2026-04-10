const fs = require('fs');
let txt = fs.readFileSync('electron/main.cjs', 'utf8');
txt = txt.replace(
  /if \(\!userHost\) \{\n.*?\n.*?\n.*?\n.*?\n.*?\n.*?\s*st\.pwBuf = "";\n\n\s*const pw = getCredPassword/g,
  `if (!userHost) {
            // If ssh prints just "Password:" without user@host, we do nothing (no guessing).
            st.currentUserHost = "";
            st.awaitingPw = false;
            st.pwBuf = "";
            ptyAuto.set(id, st);
          } else {
            st.currentUserHost = userHost;
            st.awaitingPw = true;
            st.pwBuf = "";

            const pw = getCredPassword`
);
fs.writeFileSync('electron/main.cjs', txt);
