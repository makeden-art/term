const fs = require('fs');

let content = fs.readFileSync('electron/main.cjs', 'utf-8');

const target = `ipcMain.handle("vault:setSessionSecrets", async (_evt, { sessionId, password, jumpPassword, jumpPasswords, privateKey, targetUserHost, jumpUserHost }) => {
  try {
    if (!vaultUnlocked()) return { ok: false, error: "locked" };
    if (!sessionId) return { ok: false, error: "missing sessionId" };
    const s = (currentSessions || []).find((x) => String(x?.id || "") === String(sessionId || ""));
    const targetUH = String(targetUserHost || "") || (s ? normalizeUserHost(s.user, s.host) : "");
    const jumpUH =
      String(jumpUserHost || "") ||
      (s?.jumpProxy
        ? (() => {
            const noPort = (String(s.jumpProxy).trim().split(":")[0] || "").trim();
            return noPort.includes("@") ? noPort : "";
          })()
        : "");
    const next = { ...(vaultState.sessions?.[sessionId] || {}) };
    if (password !== undefined) {
      const p = String(password || "");
      if (targetUH) setCredPassword(targetUH, p);
    }
    if (jumpPassword !== undefined) {
      const p = String(jumpPassword || "");
      if (jumpUH) setCredPassword(jumpUH, p);
    }
    if (Array.isArray(jumpPasswords)) {
      for (const jp of jumpPasswords) {
        if (jp.userHost && jp.password !== undefined) {
          setCredPassword(jp.userHost, String(jp.password));
        }
      }
    }
    if (privateKey !== undefined) {
      const k = String(privateKey || "");
      if (k) next.privateKey = k;
      else delete next.privateKey;
    }
    if (!next.privateKey) {
      if (vaultState.sessions?.[sessionId]) delete vaultState.sessions[sessionId];
    } else {
      vaultState.sessions[sessionId] = next;
    }`;

const from = `ipcMain.handle("vault:setSessionSecrets", async (_evt, { sessionId, password, jumpPassword, privateKey, targetUserHost, jumpUserHost }) => {`;
const to = `      vaultState.sessions[sessionId] = next;
    }`;

const i1 = content.indexOf(from);
const i2 = content.indexOf(to, i1);

if (i1 > 0 && i2 > i1) {
  content = content.substring(0, i1) + target + content.substring(i2 + to.length);
  fs.writeFileSync('electron/main.cjs', content);
  console.log("Patched setSessionSecrets");
} else {
  console.log("Offsets not found");
}
