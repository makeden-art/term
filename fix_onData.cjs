const fs = require('fs');
let txt = fs.readFileSync('electron/main.cjs', 'utf8');

const target = `  p.onData((data) => {
    // Auto-auth for SSH using vault secrets (after master password unlock).
    try {
      if (session?.kind === "ssh" && (session.authType || "password") === "password" && session.id && vaultUnlocked()) {
        const st = ptyAuto.get(id) || {};
        const text = String(data || "");
        const nextBuf = \`\${st.buf || ""}\${text}\`.slice(-4096);
        st.buf = nextBuf;

        // Accept host key prompt automatically (best-effort).
        if (!st.sentHostKey && /are you sure you want to continue connecting/i.test(nextBuf)) {
          st.sentHostKey = true;
          ptyAuto.set(id, st);
          p.write("yes\\n");
        }

        // Password prompt: act ONLY on explicit "user@host's password:".
        const promptLine = promptLineForSig(nextBuf);
        if (/(password|passphrase|пароль)\\s*:\\s*$/i.test(promptLine)) {
          const userHost = parseUserHostFromPasswordPrompt(promptLine);
          if (!userHost) {
            // If ssh prints just "Password:" without user@host, we do nothing (no guessing).
            st.currentUserHost = "";
            st.awaitingPw = false;
            st.pwBuf = "";
            ptyAuto.set(id, st);
          } else {
            st.currentUserHost = userHost;
            st.awaitingPw = true;
            st.pwBuf = "";

            const pw = getCredPassword(userHost);
            const sigKey = \`cred:\${userHost}\`;
            const sig = promptSig(sigKey, promptLine);
            const now = Date.now();
            const lastSig = st.lastPromptSigByKind?.[sigKey] || "";
            const lastAt = st.lastSentAtByKind?.[sigKey] || 0;
            // If ssh repeats the same prompt quickly (e.g. after a failed try),
            // allow a fast re-send to avoid getting stuck on the target hop.
            const recentlySentSame = lastSig === sig && now - lastAt < 2000;
            if (pw && !recentlySentSame) {
              st.lastPromptSigByKind = { ...(st.lastPromptSigByKind || {}), [sigKey]: sig };
              st.lastSentAtByKind = { ...(st.lastSentAtByKind || {}), [sigKey]: now };
              // Send once, then immediately clear prompt-related state so we don't
              // accidentally re-trigger and type the password into the shell after login.
              st.awaitingPw = false;
              st.pwBuf = "";
              st.currentUserHost = "";
              st.buf = "";
              ptyAuto.set(id, st);
              p.write(\`\${pw}\\n\`);
              for (const w of BrowserWindow.getAllWindows()) {
                w.webContents.send("ssh:autoPassword", { ptyId: id, userHost });
              }
            } else {
              ptyAuto.set(id, st);
            }
          }
        }

        // If auth failed, allow immediate retry on next prompt.
        // IMPORTANT: check the current chunk only (not the rolling buffer),
        // otherwise we can keep resetting state and spam passwords.
        if (/permission denied/i.test(text)) {
          st.lastPromptSigByKind = {};
          st.lastSentAtByKind = {};
          st.currentUserHost = "";
          st.awaitingPw = false;
          st.pwBuf = "";
          // Drop the rolling buffer so the previous prompt/denied line
          // won't keep matching on subsequent onData chunks.
          st.buf = "";
          ptyAuto.set(id, st);
        }

        ptyAuto.set(id, st);
      }
    } catch {}

    // Surface tmux fallback hint as a toast.
    try {
      const txt = String(data || "");
      if (txt.includes("DMTerm: tmux not installed on this host")) {
        for (const w of BrowserWindow.getAllWindows()) {
          w.webContents.send("app:warn", { kind: "tmux", message: "tmux не установлен на целевом хосте (apt install tmux)" });
        }
      }
    } catch {}

    for (const w of BrowserWindow.getAllWindows()) {
      w.webContents.send("pty:data", { id, data });
    }
  });`;

const startIdx = txt.indexOf('  p.onData((data) => {');
const endIdx = txt.indexOf('  p.onExit(() => {');
if (startIdx !== -1 && endIdx !== -1) {
    txt = txt.substring(0, startIdx) + target + '\n' + txt.substring(endIdx);
    fs.writeFileSync('electron/main.cjs', txt);
    console.log("Patched correctly");
} else {
    console.log("Could not find start or end index");
}
