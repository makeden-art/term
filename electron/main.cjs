const { app, BrowserWindow, ipcMain, dialog, safeStorage, Menu, powerMonitor } = require("electron");
const path = require("path");
const os = require("os");
const fs = require("fs/promises");
const crypto = require("crypto");
const pty = require("node-pty");
const SftpClient = require("ssh2-sftp-client");

/** @type {any[]} */
let currentSessions = [];

// Make dev + packaged use the same userData folder name.
// Otherwise secrets may appear "not saved" when switching between npm run dev and AppImage.
try {
  app.setName("DMTerm");
  if (!app.isPackaged) {
    app.setPath("userData", path.join(app.getPath("appData"), "DMTerm"));
  }
  // Helps on Windows; harmless on Linux.
  app.setAppUserModelId("local.makeden.dmterm");
} catch {}

// Some Linux/Astra setups fail GPU init and show a black screen.
// Prefer software rendering to keep the app usable.
try {
  if (process.platform === "linux") {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch("disable-gpu");
    app.commandLine.appendSwitch("disable-gpu-compositing");
    app.commandLine.appendSwitch("use-gl", "swiftshader");
  }
} catch {}

/** @type {Map<string, import('node-pty').IPty>} */
const ptys = new Map();
/** @type {Map<string, { sentHostKey?: boolean, buf?: string, promptKind?: "target"|"jump", lastPromptSigByKind?: Record<string,string>, lastSentAtByKind?: Record<string,number>, awaitingPw?: boolean, pwBuf?: string, currentUserHost?: string }>} */
const ptyAuto = new Map();
/** @type {Map<string, any>} */
const ptySession = new Map();

function configPath() {
  return path.join(app.getPath("userData"), "dmterm.config.json");
}

function legacyConfigPath() {
  // Back-compat: previous app name was AstraTerm.
  const legacyUserData = path.join(app.getPath("appData"), "AstraTerm");
  return path.join(legacyUserData, "astraterm.config.json");
}

async function migrateLegacyConfigIfNeeded() {
  try {
    // Only migrate if new config doesn't exist.
    await fs.access(configPath());
    return;
  } catch {}
  try {
    const raw = await fs.readFile(legacyConfigPath(), "utf8");
    const parsed = JSON.parse(raw);
    await writeConfigFile(parsed);
  } catch {}
}

async function readConfigFile() {
  try {
    await migrateLegacyConfigIfNeeded();
    const raw = await fs.readFile(configPath(), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed;
    return null;
  } catch {
    return null;
  }
}

async function writeConfigFile(cfg) {
  const p = configPath();
  const dir = path.dirname(p);
  await fs.mkdir(dir, { recursive: true });
  const tmp = `${p}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(cfg, null, 2), "utf8");
  await fs.rename(tmp, p);
}

// -----------------------
// Vault (master password)
// -----------------------

/**
 * Vault payload:
 * - sessions: secrets tied to AstraTerm sessionId (SFTP keys, optional)
 * - creds: passwords tied to "user@host" (works for -J and any hop depth)
 * @type {{ key: Buffer | null, sessions: Record<string, any>, creds: Record<string, { userHost: string, password?: string }> }}
 */
const vaultState = { key: null, sessions: {}, creds: {} };

/** @type {null | { saltB64: string, ivB64: string, tagB64: string, dataB64: string }} */
let vaultBlob = null;

function scryptKey(password, saltBuf) {
  const pw = String(password || "");
  // Some OpenSSL builds enforce a strict default scrypt memory limit; set maxmem explicitly.
  // Also keep a fallback profile for low-memory systems.
  try {
    return crypto.scryptSync(pw, saltBuf, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
  } catch {
    return crypto.scryptSync(pw, saltBuf, 32, { N: 1 << 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  }
}

function aesGcmEncrypt(key, plaintextUtf8) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintextUtf8), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ivB64: iv.toString("base64"),
    tagB64: tag.toString("base64"),
    dataB64: ct.toString("base64")
  };
}

function aesGcmDecrypt(key, { ivB64, tagB64, dataB64 }) {
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const pt = Buffer.concat([decipher.update(data), decipher.final()]);
  return pt.toString("utf8");
}

function vaultExists() {
  return !!vaultBlob;
}

function vaultUnlocked() {
  return !!vaultState.key;
}

function vaultLock() {
  vaultState.key = null;
  vaultState.sessions = {};
  vaultState.creds = {};
}

function vaultSetup(masterPassword) {
  const salt = crypto.randomBytes(16);
  const key = scryptKey(masterPassword, salt);
  const payload = JSON.stringify({ v: 2, check: "ok", sessions: {}, creds: {} });
  const enc = aesGcmEncrypt(key, payload);
  vaultBlob = { saltB64: salt.toString("base64"), ...enc };
  vaultState.key = key;
  vaultState.sessions = {};
  vaultState.creds = {};
}

function vaultUnlock(masterPassword) {
  if (!vaultBlob) throw new Error("vault missing");
  const salt = Buffer.from(vaultBlob.saltB64, "base64");
  const key = scryptKey(masterPassword, salt);
  const txt = aesGcmDecrypt(key, vaultBlob);
  const parsed = JSON.parse(txt);
  if (!parsed || parsed.check !== "ok") {
    throw new Error("bad vault");
  }
  vaultState.key = key;
  // Migration: older builds stored everything in `secrets`.
  if (parsed.secrets && typeof parsed.secrets === "object") {
    vaultState.sessions = parsed.secrets || {};
    vaultState.creds = {};
  } else {
    vaultState.sessions = (parsed.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {}) || {};
    vaultState.creds = (parsed.creds && typeof parsed.creds === "object" ? parsed.creds : {}) || {};
  }

  // Migration: move session-scoped ssh passwords into targeted creds (user@host).
  // After this, ssh autofill only depends on creds keyed by user@host.
  try {
    const byId = new Map((currentSessions || []).map((s) => [String(s.id || ""), s]));
    let changed = false;
    for (const [sid, sec] of Object.entries(vaultState.sessions || {})) {
      const s = byId.get(String(sid));
      if (!s || !sec || typeof sec !== "object") continue;

      // target password
      if (sec.password) {
        const uh = normalizeUserHost(s.user, s.host);
        if (uh && !getCredPassword(uh)) {
          setCredPassword(uh, String(sec.password));
          changed = true;
        }
        delete sec.password;
        changed = true;
      }

      // jump password
      if (sec.jumpPassword) {
        const jp = String(s.jumpProxy || "").trim();
        const noPort = (jp.split(":")[0] || "").trim();
        if (noPort.includes("@") && !getCredPassword(noPort)) {
          setCredPassword(noPort, String(sec.jumpPassword));
          changed = true;
        }
        delete sec.jumpPassword;
        changed = true;
      }
    }
    if (changed) {
      vaultPersistToBlob();
      // Persist is safe here; we already have the derived key in memory.
      void persistVaultToConfig();
    }
  } catch {}
}

function vaultPersistToBlob() {
  if (!vaultState.key) throw new Error("vault locked");
  if (!vaultBlob) throw new Error("vault missing");
  const payload = JSON.stringify({
    v: 2,
    check: "ok",
    sessions: vaultState.sessions || {},
    creds: vaultState.creds || {}
  });
  const enc = aesGcmEncrypt(vaultState.key, payload);
  vaultBlob = { saltB64: vaultBlob.saltB64, ...enc };
}

function getSessionSecrets(sessionId) {
  if (!vaultState.key) return null;
  return vaultState.sessions?.[sessionId] || null;
}

function parseHostFromUserHostPort(s) {
  const str = String(s || "").trim();
  if (!str) return "";
  const at = str.includes("@") ? str.split("@").slice(-1)[0] : str;
  return at.split(":")[0] || "";
}

function parseUserHostPort(s) {
  const str = String(s || "").trim();
  if (!str) return { userHost: "", host: "", port: 22 };
  const noProto = str.replace(/^ssh:\/\//, "");
  const [uh, portRaw] = noProto.split(":");
  const userHost = String(uh || "").trim();
  const host = parseHostFromUserHostPort(userHost);
  const port = Math.max(1, Number(portRaw) || 22);
  return { userHost, host, port };
}

function shSingleQuote(s) {
  const str = String(s || "");
  // Wrap in single quotes; escape any existing single quotes.
  return `'${str.replace(/'/g, `'\"'\"'`)}'`;
}

function sha256Hex(s) {
  return crypto.createHash("sha256").update(String(s || ""), "utf8").digest("hex");
}

function normalizeUserHost(user, host) {
  const u = String(user || "").trim();
  const h = String(host || "").trim();
  if (!u || !h) return "";
  return `${u}@${h}`;
}

function sanitizeTmuxName(name, fallback) {
  const raw = String(name || "").trim();
  const base = raw || String(fallback || "").trim() || "astraterm";
  const cleaned = base.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 64);
  return cleaned || "astraterm";
}

function allowedUserHosts() {
  const out = new Set();
  for (const s of currentSessions || []) {
    const target = normalizeUserHost(s?.user, s?.host);
    if (target) out.add(target);
    const jp = String(s?.jumpProxy || "").trim();
    if (jp) {
      const noPort = (jp.split(":")[0] || "").trim();
      if (noPort.includes("@")) out.add(noPort);
    }
  }
  return out;
}

function parseUserHostFromPasswordPrompt(buf) {
  const text = String(buf || "");
  // Examples:
  // - root@192.168.88.4's password:
  // - astra@62.113.81.183's password:
  // IMPORTANT: ssh -J prints multiple prompts; we must use the LAST prompt line.
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const ln = String(lines[i] || "").trimEnd();
    const m = ln.match(/([^\s@'"]+)@([^\s'":]+)'s\s+(password|passphrase)\s*:\s*$/i);
    if (m) return normalizeUserHost(m[1], m[2]);
  }
  return "";
}

function getCredPassword(userHost) {
  if (!vaultState.key) return "";
  const uh = String(userHost || "");
  if (!uh) return "";
  if (!allowedUserHosts().has(uh)) return "";
  const key = sha256Hex(uh);
  const rec = vaultState.creds?.[key];
  if (!rec || rec.userHost !== uh) return "";
  return String(rec.password || "");
}

function setCredPassword(userHost, password) {
  if (!vaultState.key) return;
  const uh = String(userHost || "");
  if (!uh) return;
  if (!allowedUserHosts().has(uh)) return;
  const pw = String(password || "");
  const key = sha256Hex(uh);
  if (!pw) {
    if (vaultState.creds?.[key]) delete vaultState.creds[key];
  } else {
    vaultState.creds[key] = { userHost: uh, password: pw };
  }
  vaultPersistToBlob();
  void persistVaultToConfig();
}

ipcMain.handle("vault:clearCredPassword", async (_evt, { userHost }) => {
  try {
    if (!vaultUnlocked()) return { ok: false, error: "locked" };
    setCredPassword(String(userHost || ""), "");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

function detectPasswordPromptKind(buf, session, st, fallbackKind) {
  const text = String(buf || "");
  const m = text.match(/([^\s@'"]+)@([^\s'"]+)'s\s+(password|passphrase)\s*:\s*$/im);
  const hostInPrompt = m?.[2] ? String(m[2]) : "";
  const jumpHost = parseHostFromUserHostPort(session?.jumpProxy);
  const targetHost = String(session?.host || "").trim();
  if (hostInPrompt && jumpHost && hostInPrompt === jumpHost) return "jump";
  if (hostInPrompt && targetHost && hostInPrompt === targetHost) return "target";
  // When the prompt doesn't include the host (often just "Password:"), pick based on progress.
  if (jumpHost) {
    // Default: first password prompt is usually jump when using -J.
    return fallbackKind || "jump";
  }
  return fallbackKind || "target";
}

function persistSessionPassword(sessionId, kind, value) {
  const prev = vaultState.sessions[sessionId] || {};
  vaultState.sessions[sessionId] = kind === "jump" ? { ...prev, jumpPassword: value } : { ...prev, password: value };
  vaultPersistToBlob();
  void persistVaultToConfig();
}

function promptLineForSig(buf) {
  const text = String(buf || "");
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const ln = lines[i];
    if (/(password|passphrase|пароль)\s*:\s*$/i.test(ln)) return ln.trimEnd();
  }
  return lines[lines.length - 1]?.trimEnd() || "";
}

function promptSig(kind, buf) {
  const line = promptLineForSig(buf);
  return `${kind}::${line}`.slice(0, 220);
}

async function persistVaultToConfig() {
  const cfg = (await readConfigFile()) || { version: 2, groups: [], sessions: [], vault: null };
  cfg.version = 2;
  cfg.vault = vaultBlob || null;
  if (cfg.secrets) delete cfg.secrets;
  await writeConfigFile(cfg);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: "DMTerm",
    backgroundColor: "#0f131a",
    icon: path.join(__dirname, "..", "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // Build an application menu (for roles/shortcuts) but hide the native menubar.
  // We render a custom menubar in the renderer and ask main to pop up submenus.
  try {
    const template = [
      {
        id: "file",
        label: "File",
        submenu: [
          { role: "quit" }
        ]
      },
      {
        id: "edit",
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" }
        ]
      },
      {
        id: "view",
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" }
        ]
      },
      {
        id: "window",
        label: "Window",
        submenu: [
          { role: "minimize" },
          { role: "close" }
        ]
      },
      {
        id: "help",
        label: "Help",
        submenu: [
          {
            label: "About DMTerm",
            click: () => {
              try {
                dialog.showMessageBox(win, {
                  type: "info",
                  title: "DMTerm",
                  message: "DMTerm",
                  detail: `Version: ${app.getVersion()}`
                });
              } catch {}
            }
          }
        ]
      }
    ];
    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
    win.setMenuBarVisibility(false);
    win.setAutoHideMenuBar(true);
  } catch {}

  const devUrl = process.env.VITE_DEV_SERVER_URL || "http://127.0.0.1:5173";
  if (!app.isPackaged) {
    win.loadURL(devUrl);
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  const logPath = path.join(app.getPath("userData"), "renderer-crash.log");
  const appendLog = async (line) => {
    try {
      const ts = new Date().toISOString();
      await fs.appendFile(logPath, `[${ts}] ${String(line || "")}\n`, "utf8");
    } catch {}
  };

  win.webContents.on("console-message", (_e, _level, message, line, sourceId) => {
    void appendLog(`console: ${sourceId}:${line} ${message}`);
  });
  win.webContents.on("render-process-gone", (_e, details) => {
    void appendLog(`render-process-gone: reason=${details?.reason} exitCode=${details?.exitCode}`);
  });
  win.webContents.on("unresponsive", () => {
    void appendLog("webcontents: unresponsive");
  });
  win.webContents.on("did-fail-load", (_e, errorCode, errorDescription, validatedURL) => {
    void appendLog(`did-fail-load: ${errorCode} ${errorDescription} url=${validatedURL}`);
  });

  // Optional: open devtools in packaged build when debugging.
  if (process.env.ASTRATERM_DEBUG === "1") {
    try {
      win.webContents.openDevTools({ mode: "detach" });
    } catch {}
  }

  // Start maximized (user can restore down).
  win.maximize();

  // Warn if running the GUI app on a remote server over SSH.
  try {
    const looksRemote = !!(process.env.SSH_CONNECTION || process.env.SSH_TTY || process.env.SSH_CLIENT);
    if (looksRemote) {
      win.webContents.once("did-finish-load", () => {
        try {
          win.webContents.send("app:warn", {
            kind: "remote",
            message: "AstraTerm запущен через SSH на удалённой машине — обычно лучше запускать GUI локально."
          });
        } catch {}
      });
    }
  } catch {}
}

ipcMain.handle("menu:popup", async (evt, { menuId, x, y }) => {
  try {
    const win = BrowserWindow.fromWebContents(evt.sender) || BrowserWindow.getFocusedWindow() || null;
    if (!win) return { ok: false };
    const appMenu = Menu.getApplicationMenu();
    if (!appMenu) return { ok: false };
    const item = appMenu.items.find((it) => String(it.id || "") === String(menuId || ""));
    if (!item || !item.submenu) return { ok: false };
    item.submenu.popup({ window: win, x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) });
    return { ok: true };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle("menu:command", async (evt, { cmd }) => {
  const win = BrowserWindow.fromWebContents(evt.sender) || BrowserWindow.getFocusedWindow() || null;
  const wc = win?.webContents || null;
  try {
    const c = String(cmd || "");
    if (c === "app:quit") {
      app.quit();
      return { ok: true };
    }
    if (!win || !wc) return { ok: false };

    // Edit-like roles
    if (c === "edit:undo") return wc.undo(), { ok: true };
    if (c === "edit:redo") return wc.redo(), { ok: true };
    if (c === "edit:cut") return wc.cut(), { ok: true };
    if (c === "edit:copy") return wc.copy(), { ok: true };
    if (c === "edit:paste") return wc.paste(), { ok: true };
    if (c === "edit:selectAll") return wc.selectAll(), { ok: true };

    // View
    if (c === "view:reload") return wc.reload(), { ok: true };
    if (c === "view:forceReload") return wc.reloadIgnoringCache(), { ok: true };
    if (c === "view:toggleDevTools") return wc.toggleDevTools(), { ok: true };
    if (c === "view:resetZoom") return wc.setZoomLevel(0), { ok: true };
    if (c === "view:zoomIn") return wc.setZoomLevel(wc.getZoomLevel() + 0.5), { ok: true };
    if (c === "view:zoomOut") return wc.setZoomLevel(wc.getZoomLevel() - 0.5), { ok: true };
    if (c === "view:toggleFullscreen") return win.setFullScreen(!win.isFullScreen()), { ok: true };

    // Window
    if (c === "window:minimize") return win.minimize(), { ok: true };
    if (c === "window:close") return win.close(), { ok: true };

    // Help
    if (c === "help:about") {
      try {
        dialog.showMessageBox(win, {
          type: "info",
          title: "DMTerm",
          message: "DMTerm",
          detail: `Version: ${app.getVersion()}`
        });
      } catch {}
      return { ok: true };
    }

    return { ok: false };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle("ssh:listIdentityFiles", async () => {
  try {
    const sshDir = path.join(os.homedir(), ".ssh");
    /** @type {{ path: string, name: string }[]} */
    const out = [];
    const deny = new Set(["authorized_keys", "known_hosts", "known_hosts.old", "config"]);
    let ents = [];
    try {
      ents = await fs.readdir(sshDir, { withFileTypes: true });
    } catch {
      ents = [];
    }
    for (const e of ents) {
      try {
        if (!e || !e.isFile()) continue;
        const name = String(e.name || "");
        if (!name || name.startsWith(".")) continue;
        if (deny.has(name)) continue;
        if (name.endsWith(".pub")) continue;
        if (name.endsWith(".pem.pub")) continue;
        // Common patterns: id_rsa, id_ed25519, *.pem, *.key
        if (!/^id_|.*\.(pem|key)$/i.test(name) && !/rsa|ed25519|ecdsa/i.test(name)) continue;
        const p = path.join(sshDir, name);
        const st = await fs.stat(p);
        if (!st.isFile()) continue;
        if (st.size < 32) continue;
        out.push({ path: p, name });
      } catch {}
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, files: out, dir: sshDir };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("ssh:pickIdentityFile", async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
    const sshDir = path.join(os.homedir(), ".ssh");
    const result = await dialog.showOpenDialog(win || undefined, {
      defaultPath: sshDir,
      properties: ["openFile"],
      filters: [{ name: "SSH key", extensions: ["pem", "key", ""] }, { name: "All files", extensions: ["*"] }]
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, error: "cancelled" };
    return { ok: true, path: result.filePaths[0] };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("window:exit-fullscreen", async () => {
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
  if (!win) return { ok: false };
  try {
    if (win.isFullScreen()) {
      win.setFullScreen(false);
    } else if (win.isMaximized()) {
      win.unmaximize();
    }
    win.show();
    win.focus();
    return { ok: true };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle("screenLock:idleSec", async () => {
  try {
    if (typeof powerMonitor?.getSystemIdleTime === "function") {
      const sec = powerMonitor.getSystemIdleTime();
      return { ok: true, sec: typeof sec === "number" && !Number.isNaN(sec) ? sec : 0 };
    }
    return { ok: false, sec: 0, error: "idle unsupported" };
  } catch (e) {
    return { ok: false, sec: 0, error: String(e?.message || e) };
  }
});

ipcMain.handle("transfer:export", async (_evt, { data, defaultName }) => {
  try {
    const result = await dialog.showSaveDialog({
      defaultPath: defaultName || "astraterm-export.json",
      filters: [{ name: "JSON", extensions: ["json"] }]
    });
    if (result.canceled || !result.filePath) return { ok: false, error: "cancelled" };
    await fs.writeFile(result.filePath, JSON.stringify(data, null, 2), "utf8");
    return { ok: true, path: result.filePath };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("transfer:import", async () => {
  try {
    const result = await dialog.showOpenDialog({
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }]
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, error: "cancelled" };
    const filePath = result.filePaths[0];
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return { ok: true, path: filePath, data: parsed };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("config:load", async () => {
  const cfg = (await readConfigFile()) || { version: 2, groups: [], sessions: [], vault: null };
  const groups = Array.isArray(cfg.groups) ? cfg.groups : [];
  const sessions = Array.isArray(cfg.sessions) ? cfg.sessions : [];
  currentSessions = sessions;
  vaultBlob =
    cfg.vault && typeof cfg.vault === "object" && cfg.vault.saltB64 && cfg.vault.ivB64 && cfg.vault.tagB64 && cfg.vault.dataB64
      ? cfg.vault
      : null;

  // Legacy migration (v1 secrets) if present.
  // We DO NOT keep legacy storage; we only try to import it into unlocked vault when user sets master password.
  /** @type {Record<string, any>} */
  const legacySecrets = cfg.secrets && typeof cfg.secrets === "object" ? cfg.secrets : {};
  /** @type {Record<string, {password?: string, privateKey?: string}>} */
  let legacyPlain = {};
  if (!vaultExists() && legacySecrets && Object.keys(legacySecrets).length > 0 && safeStorage?.isEncryptionAvailable?.()) {
    try {
      for (const [sid, sec] of Object.entries(legacySecrets)) {
        const out = {};
        if (sec?.password?.b64 && sec.password.kind === "encrypted") {
          out.password = safeStorage.decryptString(Buffer.from(sec.password.b64, "base64"));
        } else if (sec?.password?.value && sec.password.kind === "plain") {
          out.password = String(sec.password.value);
        }
        if (sec?.privateKey?.b64 && sec.privateKey.kind === "encrypted") {
          out.privateKey = safeStorage.decryptString(Buffer.from(sec.privateKey.b64, "base64"));
        } else if (sec?.privateKey?.value && sec.privateKey.kind === "plain") {
          out.privateKey = String(sec.privateKey.value);
        }
        if (out.password || out.privateKey) legacyPlain[sid] = out;
      }
    } catch {
      legacyPlain = {};
    }
  }

  return {
    ok: true,
    groups,
    sessions,
    vault: {
      exists: vaultExists(),
      unlocked: vaultUnlocked(),
      legacyImportAvailable: Object.keys(legacyPlain).length > 0
    }
  };
});

ipcMain.handle("config:save", async (_evt, { groups, sessions }) => {
  try {
    const nextGroups = Array.isArray(groups) ? groups.filter((x) => typeof x === "string") : [];
    const nextSessions = Array.isArray(sessions) ? sessions : [];
    currentSessions = nextSessions;

    const cleanSessions = nextSessions.map((s) => {
      const out = { ...s };
      delete out.password;
      delete out.jumpPassword;
      delete out.privateKey;
      return out;
    });

    // IMPORTANT: Do NOT derive vault secrets from renderer session objects here.
    // Renderer may not have secrets hydrated (or may intentionally omit them),
    // and we must not accidentally wipe secrets for other sessions.
    // But if a session is deleted, we should also delete its secrets (when vault is unlocked).
    if (vaultUnlocked()) {
      const ids = new Set(cleanSessions.map((s) => s.id));
      let changed = false;
      for (const sid of Object.keys(vaultState.sessions || {})) {
        if (!ids.has(sid)) {
          delete vaultState.sessions[sid];
          changed = true;
        }
      }
      // Also prune creds that don't belong to any existing session.
      const allowed = allowedUserHosts();
      for (const [k, rec] of Object.entries(vaultState.creds || {})) {
        if (!rec?.userHost || !allowed.has(String(rec.userHost))) {
          delete vaultState.creds[k];
          changed = true;
        }
      }
      if (changed) {
        vaultPersistToBlob();
      }
    }

    const cfg = {
      version: 2,
      groups: nextGroups,
      sessions: cleanSessions,
      vault: vaultBlob || null
    };
    await writeConfigFile(cfg);
    return { ok: true, vault: { exists: vaultExists(), unlocked: vaultUnlocked() } };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("vault:status", async () => {
  return { ok: true, exists: vaultExists(), unlocked: vaultUnlocked() };
});

ipcMain.handle("vault:setup", async (_evt, { password }) => {
  try {
    if (vaultExists()) return { ok: false, error: "vault exists" };
    if (!password || String(password).length < 4) return { ok: false, error: "password too short" };
    vaultSetup(password);
    const cfg = (await readConfigFile()) || { version: 2, groups: [], sessions: [], vault: null };
    cfg.version = 2;
    cfg.vault = vaultBlob;
    // Drop legacy secrets field if present.
    if (cfg.secrets) delete cfg.secrets;
    await writeConfigFile(cfg);
    return { ok: true, exists: true, unlocked: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("vault:unlock", async (_evt, { password }) => {
  try {
    if (!vaultExists()) return { ok: false, error: "vault missing" };
    vaultUnlock(password);
    return { ok: true, exists: true, unlocked: true };
  } catch {
    vaultLock();
    return { ok: false, error: "bad password" };
  }
});

ipcMain.handle("vault:lock", async () => {
  vaultLock();
  return { ok: true, exists: vaultExists(), unlocked: false };
});

ipcMain.handle("vault:changePassword", async (_evt, { oldPassword, newPassword }) => {
  try {
    if (!vaultUnlocked()) return { ok: false, error: "locked" };
    if (!vaultBlob) return { ok: false, error: "vault missing" };
    const oldKey = scryptKey(oldPassword, Buffer.from(vaultBlob.saltB64, "base64"));
    if (!vaultState.key || oldKey.length !== vaultState.key.length || !crypto.timingSafeEqual(vaultState.key, oldKey)) {
      return { ok: false, error: "bad old password" };
    }
    const next = String(newPassword || "");
    if (next.length < 4) return { ok: false, error: "password too short" };
    const newSalt = crypto.randomBytes(16);
    const newKey = scryptKey(next, newSalt);
    const payload = JSON.stringify({
      v: 2,
      check: "ok",
      sessions: vaultState.sessions || {},
      creds: vaultState.creds || {}
    });
    const enc = aesGcmEncrypt(newKey, payload);
    vaultBlob = { saltB64: newSalt.toString("base64"), ...enc };
    vaultState.key = newKey;
    await persistVaultToConfig();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("vault:getSessionSecrets", async (_evt, { sessionId, targetUserHost, jumpUserHost }) => {
  if (!vaultUnlocked()) return { ok: false, error: "locked" };
  const sec = getSessionSecrets(sessionId) || {};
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
  return {
    ok: true,
    secrets: {
      password: (targetUH ? getCredPassword(targetUH) : "") || "",
      jumpPassword: (jumpUH ? getCredPassword(jumpUH) : "") || "",
      privateKey: sec.privateKey || ""
    }
  };
});

ipcMain.handle("vault:setSessionSecrets", async (_evt, { sessionId, password, jumpPassword, privateKey, targetUserHost, jumpUserHost }) => {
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
    if (privateKey !== undefined) {
      const k = String(privateKey || "");
      if (k) next.privateKey = k;
      else delete next.privateKey;
    }
    if (!next.privateKey) {
      if (vaultState.sessions?.[sessionId]) delete vaultState.sessions[sessionId];
    } else {
      vaultState.sessions[sessionId] = next;
    }
    vaultPersistToBlob();
    await persistVaultToConfig();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("pty:start", async (_evt, req) => {
  const { cols, rows, session } = req;
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const shell = process.platform === "win32" ? "powershell.exe" : (process.env.SHELL || "/bin/bash");

  /** @type {string} */
  let file = shell;
  /** @type {string[]} */
  let args = [];

  if (session?.kind === "local" && session?.useTmux) {
    file = "tmux";
    args = ["new", "-A", "-s", sanitizeTmuxName(session?.tmuxSession, "dmterm_local")];
  } else if (session?.kind === "ssh") {
    // Uses system ssh to keep auth behavior consistent with Astra.
    // Note: key/passphrase prompts will show in terminal.
    file = "ssh";
    args = [];
    if (session.port) args.push("-p", String(session.port));
    if (session.identityFile) args.push("-i", session.identityFile);
    const jumpProxy = String(session.jumpProxy || "").trim();
    const jumpIdentityFile = String(session.jumpIdentityFile || "").trim();
    if (jumpProxy) {
      if (jumpIdentityFile) {
        // Use ProxyCommand so jump and target can have different identity files.
        const jp = parseUserHostPort(jumpProxy);
        const proxyCmd = `ssh -i ${shSingleQuote(jumpIdentityFile)} -p ${jp.port} -W %h:%p ${jp.userHost}`;
        args.push("-o", `ProxyCommand=${proxyCmd}`);
      } else {
        args.push("-J", jumpProxy);
      }
    }
    if (session.localForwards) {
      const parts = String(session.localForwards)
        .split(/[\n,]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      for (const p of parts) args.push("-L", p);
    }
    if (session.forwardX11) args.push("-X");
    if (session.forwardX11Trusted) args.push("-Y");
    const target = session.user ? `${session.user}@${session.host}` : session.host;
    args.push(target);
    if (session.useTmux) {
      args.push("-tt");
      const tn = sanitizeTmuxName(session?.tmuxSession, session?.id ? `dmterm_${String(session.id).slice(-8)}` : "dmterm");
      // If tmux is missing on the remote host, do not drop the session silently.
      // Fall back to an interactive shell with a clear hint.
      args.push(
        `sh -lc 'command -v tmux >/dev/null 2>&1 && exec tmux new -A -s ${tn} || { echo \"DMTerm: tmux not installed on this host (apt install tmux)\"; exec /bin/bash -l; }'`
      );
    } else if (session.command) {
      args.push(session.command);
    }
  }

  /** @type {import('node-pty').IPty} */
  let p;
  try {
    p = pty.spawn(file, args, {
      name: "xterm-256color",
      cols: cols || 120,
      rows: rows || 30,
      cwd: os.homedir(),
      env: process.env
    });
  } catch (e) {
    // If local tmux isn't installed, fall back to shell.
    p = pty.spawn(shell, [], {
      name: "xterm-256color",
      cols: cols || 120,
      rows: rows || 30,
      cwd: os.homedir(),
      env: process.env
    });
    for (const w of BrowserWindow.getAllWindows()) {
      w.webContents.send("app:warn", { kind: "tmux", message: "tmux не найден: открылся обычный shell" });
    }
  }

  ptys.set(id, p);
  ptyAuto.set(id, {});
  ptySession.set(id, session || null);

  p.onData((data) => {
    // Auto-auth for SSH using vault secrets (after master password unlock).
    try {
      if (session?.kind === "ssh" && (session.authType || "password") === "password" && session.id && vaultUnlocked()) {
        const st = ptyAuto.get(id) || {};
        const text = String(data || "");
        const nextBuf = `${st.buf || ""}${text}`.slice(-4096);
        st.buf = nextBuf;

        // Accept host key prompt automatically (best-effort).
        if (!st.sentHostKey && /are you sure you want to continue connecting/i.test(nextBuf)) {
          st.sentHostKey = true;
          ptyAuto.set(id, st);
          p.write("yes\n");
        }

        // Password prompt: act ONLY on explicit "user@host's password:".
        const promptLine = promptLineForSig(nextBuf);
        if (/(password|passphrase|пароль)\s*:\s*$/i.test(promptLine)) {
          const userHost = parseUserHostFromPasswordPrompt(promptLine);
          if (!userHost) {
            // If ssh prints just "Password:" without user@host, we do nothing (no guessing).
            st.currentUserHost = "";
            st.awaitingPw = false;
            st.pwBuf = "";
            ptyAuto.set(id, st);
            return;
          }

          st.currentUserHost = userHost;
          st.awaitingPw = true;
          st.pwBuf = "";

          const pw = getCredPassword(userHost);
          const sigKey = `cred:${userHost}`;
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
            p.write(`${pw}\n`);
            for (const w of BrowserWindow.getAllWindows()) {
              w.webContents.send("ssh:autoPassword", { ptyId: id, userHost });
            }
          } else {
            ptyAuto.set(id, st);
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
  });
  p.onExit(() => {
    ptys.delete(id);
    ptyAuto.delete(id);
    ptySession.delete(id);
    for (const w of BrowserWindow.getAllWindows()) {
      w.webContents.send("pty:exit", { id });
    }
  });

  return { id };
});

ipcMain.handle("pty:write", async (_evt, { id, data }) => {
  const p = ptys.get(id);
  if (!p) return;
  p.write(data);
});

ipcMain.handle("pty:resize", async (_evt, { id, cols, rows }) => {
  const p = ptys.get(id);
  if (!p) return;
  p.resize(cols, rows);
});

ipcMain.handle("pty:kill", async (_evt, { id }) => {
  const p = ptys.get(id);
  if (!p) return;
  try {
    p.kill();
  } finally {
    ptys.delete(id);
  }
});

async function buildSftpConnectCfg(session) {
  const base = {
    host: session.host,
    port: session.port || 22,
    username: session.user
  };
  if (!base.username) delete base.username;

  const sec = session.id ? getSessionSecrets(session.id) : null;
  const targetUH = normalizeUserHost(session?.user, session?.host);
  const password = session.password || sec?.password || (targetUH ? getCredPassword(targetUH) : "") || "";
  const identityFile = String(session.identityFile || "").trim();
  if (identityFile) {
    try {
      const privateKey = await fs.readFile(identityFile, "utf8");
      if (privateKey) base.privateKey = privateKey;
    } catch {
      // Fall back to password (vault) if key file is unreadable.
      if (password) base.password = password;
    }
  } else {
    if (password) base.password = password;
  }

  return base;
}

ipcMain.handle("sftp:list", async (_evt, { session, remotePath }) => {
  const sftp = new SftpClient();
  try {
    const connectCfg = await buildSftpConnectCfg(session);
    await sftp.connect(connectCfg);
    const list = await sftp.list(remotePath || ".");
    return {
      ok: true,
      items: list.map((x) => ({
        name: x.name,
        type: x.type, // '-' or 'd' or 'l'
        size: x.size,
        modifyTime: x.modifyTime
      }))
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    try {
      await sftp.end();
    } catch {}
  }
});

ipcMain.handle("sftp:download", async (_evt, { session, remotePath, filename }) => {
  const sftp = new SftpClient();
  try {
    const result = await dialog.showSaveDialog({
      defaultPath: filename || "download.bin"
    });
    if (result.canceled || !result.filePath) return { ok: false, error: "cancelled" };

    const connectCfg = await buildSftpConnectCfg(session);
    await sftp.connect(connectCfg);
    await sftp.fastGet(remotePath, result.filePath);
    return { ok: true, path: result.filePath };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    try {
      await sftp.end();
    } catch {}
  }
});

ipcMain.handle("sftp:upload", async (_evt, { session, remoteDir }) => {
  const sftp = new SftpClient();
  try {
    const result = await dialog.showOpenDialog({
      properties: ["openFile"]
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, error: "cancelled" };
    const localPath = result.filePaths[0];
    const base = path.basename(localPath);
    const target = `${remoteDir || "."}/${base}`;

    const connectCfg = await buildSftpConnectCfg(session);
    await sftp.connect(connectCfg);
    await sftp.fastPut(localPath, target);
    return { ok: true, remotePath: target };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    try {
      await sftp.end();
    } catch {}
  }
});

