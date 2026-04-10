const fs = require('fs');

let content = fs.readFileSync('electron/main.cjs', 'utf-8');

const target = `ipcMain.handle("vault:getSessionSecrets", async (_evt, { sessionId, targetUserHost, jumpUserHost, jumpUserHosts }) => {
  if (!vaultUnlocked()) return { ok: false, error: "locked" };
  const sec = getSessionSecrets(sessionId) || {};
  const s = (currentSessions || []).find((x) => String(x?.id || "") === String(sessionId || ""));
  const targetUH = String(targetUserHost || "") || (s ? normalizeUserHost(s.user, s.host) : "");
  
  const jpRecords = {};
  if (Array.isArray(jumpUserHosts)) {
    for (const juh of jumpUserHosts) {
      if (juh) jpRecords[String(juh)] = getCredPassword(String(juh)) || "";
    }
  }

  const jumpUH =
    String(jumpUserHost || "") ||
    (s?.jumpProxy
      ? (() => {
          const noPort = (String(s.jumpProxy).trim().split(":")[0] || "").trim();
          return noPort.includes("@") ? noPort : "";
        })()
      : "");
  return {
    ok: true,
    secrets: {
      password: (targetUH ? getCredPassword(targetUH) : "") || "",
      jumpPassword: (jumpUH ? getCredPassword(jumpUH) : "") || "",
      jumpPasswords: jpRecords,
      privateKey: sec.privateKey || ""
    }
  };
});`;

const from = `ipcMain.handle("vault:getSessionSecrets", async (_evt, { sessionId, targetUserHost, jumpUserHost }) => {`;
const to = `    }
  };
});`;

const i1 = content.indexOf(from);
const i2 = content.indexOf(to, i1);

if (i1 > 0 && i2 > i1) {
  content = content.substring(0, i1) + target + content.substring(i2 + to.length);
  fs.writeFileSync('electron/main.cjs', content);
  console.log("Patched getSessionSecrets");
} else {
  console.log("Offsets not found");
}
