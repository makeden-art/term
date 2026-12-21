const { app, BrowserWindow, ipcMain, dialog, safeStorage, Menu, powerMonitor, clipboard } = require("electron");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");
const fs = require("fs/promises");
fs.promises = fs;
const fsSync = require("fs");
const crypto = require("crypto");
const { promisify } = require("util");
const scryptAsync = promisify(crypto.scrypt);
let pty;
try {
  const unpackedPty = path.join(process.resourcesPath || "", "app.asar.unpacked", "node_modules", "node-pty");
  if (process.resourcesPath && fsSync.existsSync(unpackedPty)) {
    pty = require(unpackedPty);
  } else {
    pty = require("node-pty");
  }
} catch (err1) {
  try {
    pty = require("node-pty");
  } catch (err2) {
    console.error("Failed to load node-pty:", err1?.message || err1, err2?.message || err2);
  }
}
const SftpClient = require("ssh2-sftp-client");
const { Client: SshClient } = require("ssh2");
const { parseOpenSshConfigForImport } = require("./parse-openssh-config.cjs");
const { verifySshHostKey, trustTofuCert } = require("./tlsTrust.cjs");
const { performance: perfHooksNow } = require("perf_hooks");

function dmtermPerfEnvOn() {
  const v = String(process.env.DMTERM_PERF || "").trim();
  return v === "1" || /^true$/i.test(v);
}

// Chromium в stderr на части Linux «слипается» с PTY локального shell. При DMTERM_PERF=1 шум особенно мешает.
// DMTERM_QUIET_CHROMIUM=0 отключает приглушение даже при профилировании.
const _qc = String(process.env.DMTERM_QUIET_CHROMIUM || "").trim();
const quietChromium =
  _qc === "1" || /^true$/i.test(_qc) || (dmtermPerfEnvOn() && _qc !== "0");
if (quietChromium) {
  try {
    app.commandLine.appendSwitch("log-level", "3");
  } catch {
    /* ignore */
  }
}

/** Узкие места: DMTERM_PERF=1 — логи main в userData/dmterm-perf.log (см. DMTERM_PERF_STDERR). */
let dmtermPerfFilePathCache = "";
function dmtermPerfLogFilePath() {
  if (dmtermPerfFilePathCache) return dmtermPerfFilePathCache;
  const fromEnv = String(process.env.DMTERM_PERF_LOG || "").trim();
  if (fromEnv) {
    dmtermPerfFilePathCache = fromEnv;
    return dmtermPerfFilePathCache;
  }
  try {
    dmtermPerfFilePathCache = path.join(app.getPath("userData"), "dmterm-perf.log");
  } catch {
    dmtermPerfFilePathCache = path.join(os.tmpdir(), "dmterm-perf.log");
  }
  return dmtermPerfFilePathCache;
}

function dmtermPerfEnabled() {
  return dmtermPerfEnvOn();
}
function dmtermPerfNow() {
  return perfHooksNow.now();
}
function dmtermPerfLog(phase, ms, extra = "") {
  if (!dmtermPerfEnabled()) return;
  const tail = extra ? ` ${extra}` : "";
  const line = `[DMTerm perf][main] ${phase}: ${ms.toFixed(1)}ms${tail}\n`;
  try {
    fsSync.appendFileSync(dmtermPerfLogFilePath(), line, "utf8");
  } catch {
    /* ignore */
  }
  // В stderr только по явному запросу: иначе на части Linux stderr Electron «слипается» с PTY
  // локального терминала — строки с новой строкой уходят в bash как команды.
  if (String(process.env.DMTERM_PERF_STDERR || "").trim() === "1") {
    try {
      process.stderr.write(line);
    } catch {
      console.log(line.trimEnd());
    }
  }
}

/** @type {any[]} */
let currentSessions = [];

/** Кэш: realUserHomeDir() дергает getent/readFile — при каждом pty:start это давит UI. */
let cachedRealUserHomeDir = null;

function passwdHomeDirForUid(uidNum) {
  const r = spawnSync("getent", ["passwd", String(uidNum)], { encoding: "utf8" });
  if (r.error || r.status !== 0 || !r.stdout) return "";
  const dir = String(r.stdout).split(":")[5];
  if (dir && dir.startsWith("/") && dir !== "/root") return dir;
  return "";
}

/**
 * Домашний каталог пользователя для ~/.ssh, cwd shell и т.д.
 * Процесс может идти с euid 0 и HOME=/root, а ключи нужны пользователя, который запустил приложение.
 * Результат кэшируется: иначе каждый pty:start синхронно гоняет getent и подвисает UI.
 */
function realUserHomeDir() {
  if (cachedRealUserHomeDir) return cachedRealUserHomeDir;

  if (process.platform === "win32") {
    const up = String(process.env.USERPROFILE || "").trim();
    if (up) {
      cachedRealUserHomeDir = up;
      return cachedRealUserHomeDir;
    }
    try {
      if (app.isReady()) {
        const h = app.getPath("home");
        if (h) {
          cachedRealUserHomeDir = h;
          return cachedRealUserHomeDir;
        }
      }
    } catch {}
    cachedRealUserHomeDir = os.homedir();
    return cachedRealUserHomeDir;
  }

  const uid = typeof process.getuid === "function" ? process.getuid() : -1;
  const envHome = String(process.env.HOME || "").trim();
  const sudoUser = String(process.env.SUDO_USER || "").trim();
  const homeOverride = String(process.env.DMTERM_USER_HOME || "").trim();
  if (homeOverride && fsSync.existsSync(homeOverride)) {
    cachedRealUserHomeDir = path.resolve(homeOverride);
    return cachedRealUserHomeDir;
  }

  if (sudoUser && (uid === 0 || envHome === "/root")) {
    const safe = sudoUser.replace(/[^a-zA-Z0-9._-]/g, "");
    if (safe) {
      const r = spawnSync("getent", ["passwd", safe], { encoding: "utf8" });
      if (!r.error && r.status === 0 && r.stdout) {
        const dir = String(r.stdout).split(":")[5];
        if (dir && dir.startsWith("/") && dir !== "/root") {
          cachedRealUserHomeDir = dir;
          return cachedRealUserHomeDir;
        }
      }
    }
  }

  if (uid === 0) {
    const sudoUid = parseInt(String(process.env.SUDO_UID || ""), 10);
    if (Number.isFinite(sudoUid) && sudoUid > 0) {
      const h = passwdHomeDirForUid(sudoUid);
      if (h) {
        cachedRealUserHomeDir = h;
        return cachedRealUserHomeDir;
      }
    }
    const pk = parseInt(String(process.env.PKEXEC_UID || ""), 10);
    if (Number.isFinite(pk) && pk > 0) {
      const h = passwdHomeDirForUid(pk);
      if (h) {
        cachedRealUserHomeDir = h;
        return cachedRealUserHomeDir;
      }
    }
    const xd = String(process.env.XDG_RUNTIME_DIR || "").trim();
    const m = xd.match(/^\/run\/user\/(\d+)$/);
    if (m) {
      const ru = parseInt(m[1], 10);
      if (Number.isFinite(ru) && ru > 0) {
        const h = passwdHomeDirForUid(ru);
        if (h) {
          cachedRealUserHomeDir = h;
          return cachedRealUserHomeDir;
        }
      }
    }
    try {
      const raw = String(fsSync.readFileSync("/proc/self/loginuid", "utf8") || "").trim();
      const louid = parseInt(raw, 10);
      if (Number.isFinite(louid) && louid > 0 && louid < 4294967294) {
        const h = passwdHomeDirForUid(louid);
        if (h) {
          cachedRealUserHomeDir = h;
          return cachedRealUserHomeDir;
        }
      }
    } catch {}
  }

  if (uid > 0 && (!envHome || envHome === "/root")) {
    const h = passwdHomeDirForUid(uid);
    if (h) {
      cachedRealUserHomeDir = h;
      return cachedRealUserHomeDir;
    }
  }

  try {
    if (app.isReady()) {
      const h = app.getPath("home");
      if (h) {
        cachedRealUserHomeDir = h;
        return cachedRealUserHomeDir;
      }
    }
  } catch {}

  if (envHome) {
    cachedRealUserHomeDir = envHome;
    return cachedRealUserHomeDir;
  }
  cachedRealUserHomeDir = os.homedir();
  return cachedRealUserHomeDir;
}

// Make dev + packaged use the exact same userData folder name.
// Always resolve candidate directories (DMTerm, dmterm, AstraTerm) on Linux and Windows.
try {
  app.setName("DMTerm");
  const primaryUserData = path.join(app.getPath("appData"), "DMTerm");
  app.setPath("userData", primaryUserData);
  // Helps on Windows; harmless on Linux.
  app.setAppUserModelId("local.makeden.dmterm");
} catch {}

// Some Linux/Astra setups fail GPU init and show a black screen — по умолчанию софтварный рендер.
// Если GPU-драйвер нормальный, а UI «вялый»: DMTERM_ENABLE_GPU=1 (или true) перед запуском.
try {
  if (process.platform === "linux") {
    const env = String(process.env.DMTERM_ENABLE_GPU || "").trim();
    const enableGpu = env === "1" || /^true$/i.test(env);
    if (!enableGpu) {
      app.disableHardwareAcceleration();
      app.commandLine.appendSwitch("disable-gpu");
      app.commandLine.appendSwitch("disable-gpu-compositing");
      app.commandLine.appendSwitch("use-gl", "swiftshader");
    }
  }
} catch {}

/** @type {Map<string, import('node-pty').IPty>} */
const ptys = new Map();
/** @type {Map<string, { sentHostKey?: boolean, buf?: string, promptKind?: "target"|"jump", lastPromptSigByKind?: Record<string,string>, lastSentAtByKind?: Record<string,number>, awaitingPw?: boolean, pwBuf?: string, currentUserHost?: string }>} */
const ptyAuto = new Map();
/** @type {Map<string, any>} */
const ptySession = new Map();
/** @type {Map<string, { id: string, sessionId: string, sessionName: string, host: string, user: string, startTime: number, chunks: string[] }>} */
const ptyLogs = new Map();

function stripAnsi(str) {
  return String(str || "")
    // Strip OSC sequences (e.g. \x1b]0;title\x07 or \x1b]0;title\x1b\\)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    // Strip CSI sequences (e.g. \x1b[?2004h, \x1b[31m, etc.)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    // Strip standard 2-char escape sequences
    .replace(/\x1b[@-Z\\-_]/g, "")
    // Normalize carriage returns and strip null bytes
    .replace(/\x00/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    // Remove unwanted control characters (except newline \n and tab \t)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

function formatLogWithTimestamps(rawText, startTime, endTime) {
  const clean = stripAnsi(rawText);
  const rawLines = clean.split("\n");
  const filtered = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trimEnd();
    if (!line && filtered.length > 0 && !filtered[filtered.length - 1]) continue;
    filtered.push(line);
  }

  const durationMs = Math.max(0, endTime - startTime);
  const lineCount = filtered.length;
  const timeStep = lineCount > 1 ? durationMs / (lineCount - 1) : 0;

  const timestampedLines = filtered.map((line, idx) => {
    if (!line.trim()) return "";
    const lineTime = new Date(startTime + Math.round(idx * timeStep));
    const hh = String(lineTime.getHours()).padStart(2, "0");
    const mm = String(lineTime.getMinutes()).padStart(2, "0");
    const ss = String(lineTime.getSeconds()).padStart(2, "0");
    return `[${hh}:${mm}:${ss}] ${line}`;
  });

  return timestampedLines.join("\n");
}

function getSessionLogsDir() {
  const p = path.join(app.getPath("userData"), "protected_session_logs");
  if (!fsSync.existsSync(p)) {
    fsSync.mkdirSync(p, { recursive: true });
  }
  return p;
}

let cachedFallbackLogKey = null;

function getLogEncryptionKey() {
  if (vaultState.key) return vaultState.key;
  if (cachedFallbackLogKey) return cachedFallbackLogKey;

  const userDataDir = app.getPath("userData");
  const keyFile = path.join(userDataDir, "dmterm_log_key.bin");
  try {
    if (fsSync.existsSync(keyFile)) {
      const rawBuf = fsSync.readFileSync(keyFile);
      let hex = "";
      if (safeStorage?.isEncryptionAvailable?.()) {
        try {
          hex = safeStorage.decryptString(rawBuf).trim();
        } catch {
          hex = rawBuf.toString("utf8").trim();
        }
      } else {
        hex = rawBuf.toString("utf8").trim();
      }
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedFallbackLogKey = Buffer.from(hex, "hex");
        return cachedFallbackLogKey;
      }
    }
  } catch {
    /* regenerate on unreadable key file */
  }

  const key = crypto.randomBytes(32);
  const hex = key.toString("hex");
  try {
    fsSync.mkdirSync(userDataDir, { recursive: true });
    if (safeStorage?.isEncryptionAvailable?.()) {
      const encryptedBuf = safeStorage.encryptString(hex);
      fsSync.writeFileSync(keyFile, encryptedBuf, { mode: 0o600 });
    } else {
      fsSync.writeFileSync(keyFile, hex, { encoding: "utf8", mode: 0o600 });
    }
  } catch {
    /* keep key cached in memory even if disk write fails */
  }
  cachedFallbackLogKey = key;
  return cachedFallbackLogKey;
}

async function saveEncryptedSessionLog(logData) {
  try {
    const logsDir = getSessionLogsDir();
    const filePath = path.join(logsDir, `${logData.id}.dmterm_log`);
    const key = getLogEncryptionKey();
    const encrypted = aesGcmEncrypt(key, JSON.stringify(logData));
    await fs.writeFile(filePath, JSON.stringify(encrypted), "utf8");
  } catch (e) {
    console.error("saveEncryptedSessionLog error:", e);
  }
}

const ptyLastTail = new Map();

function teardownPty(id, exitCode, signal) {
  const existed = ptys.has(id);
  const sess = ptySession.get(id);
  const tail = ptyLastTail.get(id) || "";
  ptyLastTail.delete(id);
  ptys.delete(id);
  ptyAuto.delete(id);
  ptySession.delete(id);

  const isSshDrop =
    Boolean(sess?.kind === "ssh" || sess?.id) &&
    (exitCode === 255 ||
      Boolean(signal) ||
      /closed by remote host|broken pipe|connection reset|timed out|client_loop:\s*send disconnect|network error|software caused connection abort/i.test(tail));

  const al = ptyLogs.get(id);
  if (al) {
    ptyLogs.delete(id);
    if (al.chunks.length > 0) {
      const endTime = Date.now();
      const raw = al.chunks.join("");
      const clean = formatLogWithTimestamps(raw, al.startTime, endTime);
      const lines = clean.split("\n");
      const logData = {
        id: al.id,
        sessionId: al.sessionId,
        sessionName: al.sessionName,
        host: al.host,
        user: al.user,
        startTime: al.startTime,
        endTime,
        durationSec: Math.max(1, Math.round((endTime - al.startTime) / 1000)),
        linesCount: lines.length,
        text: clean
      };
      void saveEncryptedSessionLog(logData);
    }
  }

  if (!existed) return;
  for (const w of BrowserWindow.getAllWindows()) {
    w.webContents.send("pty:exit", { id, exitCode, signal, connectionLost: isSshDrop });
  }
}

/** Kill every PTY so ssh/cmd/powershell trees do not survive after the app exits (Windows in particular). */
function disposeAllPtyProcesses() {
  for (const [id, p] of ptys.entries()) {
    try {
      p.kill();
    } catch {}
    teardownPty(id);
  }
  ptys.clear();
  ptyAuto.clear();
  ptySession.clear();
  ptyLogs.clear();
}


function getCandidateUserDataDirs() {
  const dirs = new Set();
  try {
    dirs.add(app.getPath("userData"));
  } catch {}
  try {
    const appData = app.getPath("appData");
    dirs.add(path.join(appData, "DMTerm"));
    dirs.add(path.join(appData, "dmterm"));
    dirs.add(path.join(appData, "AstraTerm"));
    dirs.add(path.join(appData, "astraterm"));
  } catch {}
  try {
    const home = realUserHomeDir();
    if (home) {
      dirs.add(path.join(home, ".config", "DMTerm"));
      dirs.add(path.join(home, ".config", "dmterm"));
      dirs.add(path.join(home, ".config", "AstraTerm"));
      dirs.add(path.join(home, ".config", "astraterm"));
      dirs.add(path.join(home, "DMTerm"));
      dirs.add(path.join(home, "dmterm"));
    }
  } catch {}
  try {
    const rawHome = os.homedir();
    if (rawHome) {
      dirs.add(path.join(rawHome, ".config", "DMTerm"));
      dirs.add(path.join(rawHome, ".config", "dmterm"));
      dirs.add(path.join(rawHome, ".config", "AstraTerm"));
      dirs.add(path.join(rawHome, ".config", "astraterm"));
      dirs.add(path.join(rawHome, "DMTerm"));
      dirs.add(path.join(rawHome, "dmterm"));
    }
  } catch {}
  if (process.platform === "win32") {
    if (process.env.APPDATA) {
      dirs.add(path.join(process.env.APPDATA, "DMTerm"));
      dirs.add(path.join(process.env.APPDATA, "dmterm"));
      dirs.add(path.join(process.env.APPDATA, "AstraTerm"));
    }
    if (process.env.LOCALAPPDATA) {
      dirs.add(path.join(process.env.LOCALAPPDATA, "DMTerm"));
      dirs.add(path.join(process.env.LOCALAPPDATA, "dmterm"));
    }
  }
  return Array.from(dirs).filter(Boolean);
}

function calculateConfigScore(cfg) {
  if (!cfg || typeof cfg !== "object") return -1;
  let score = 0;
  if (Array.isArray(cfg.sessions) && cfg.sessions.length > 0) {
    score += cfg.sessions.length * 10;
  }
  if (Array.isArray(cfg.groups) && cfg.groups.length > 0) {
    score += cfg.groups.length * 2;
  }
  if (cfg.vault && typeof cfg.vault === "object" && cfg.vault.saltB64) {
    score += 50;
  }
  if (Array.isArray(cfg.workspaces) && cfg.workspaces.length > 0) {
    score += cfg.workspaces.length * 5;
  }
  return score;
}

function configPath() {
  return path.join(app.getPath("userData"), "dmterm.config.json");
}

let multiCandidateMigrateAttempted = false;

async function migrateLegacyAndCandidateConfigs() {
  if (multiCandidateMigrateAttempted) return;
  multiCandidateMigrateAttempted = true;

  try {
    const targetDir = app.getPath("userData");
    await fs.mkdir(targetDir, { recursive: true });
    const targetConfig = configPath();
    const targetLogsDir = getSessionLogsDir();

    let targetData = null;
    let targetScore = -1;
    try {
      const raw = await fs.readFile(targetConfig, "utf8");
      targetData = JSON.parse(raw);
      targetScore = calculateConfigScore(targetData);
    } catch {
      targetData = null;
      targetScore = -1;
    }

    const candidateDirs = getCandidateUserDataDirs();
    let bestCandidateCfg = null;
    let bestCandidateScore = -1;
    let bestCandidatePath = "";

    for (const candDir of candidateDirs) {
      const possibleFiles = [
        path.join(candDir, "dmterm.config.json"),
        path.join(candDir, "dmterm.config.json.bak"),
        path.join(candDir, "astraterm.config.json"),
        path.join(candDir, "astraterm.config.json.bak")
      ];
      try {
        if (fsSync.existsSync(candDir)) {
          const allEntries = fsSync.readdirSync(candDir);
          for (const ent of allEntries) {
            if (ent.includes("dmterm.config.json") || ent.includes("astraterm.config.json")) {
              const fullP = path.join(candDir, ent);
              if (!possibleFiles.includes(fullP)) {
                possibleFiles.push(fullP);
              }
            }
          }
        }
      } catch {}
      for (const filePath of possibleFiles) {
        if (filePath === targetConfig && targetScore > 0) continue;
        try {
          const raw = await fs.readFile(filePath, "utf8");
          const parsed = JSON.parse(raw);
          const score = calculateConfigScore(parsed);
          if (score > bestCandidateScore) {
            bestCandidateScore = score;
            bestCandidateCfg = parsed;
            bestCandidatePath = filePath;
          }
        } catch {}
      }

      // Also migrate any session logs found in candidate dirs
      try {
        const candLogsDir = path.join(candDir, "protected_session_logs");
        if (candLogsDir !== targetLogsDir && fsSync.existsSync(candLogsDir)) {
          const files = await fs.readdir(candLogsDir);
          for (const f of files) {
            if (f.endsWith(".dmterm_log")) {
              const srcFile = path.join(candLogsDir, f);
              const dstFile = path.join(targetLogsDir, f);
              if (!fsSync.existsSync(dstFile)) {
                try {
                  await fs.copyFile(srcFile, dstFile);
                } catch {}
              }
            }
          }
        }
      } catch {}

      // Migrate log secret key seed if target does not have one
      try {
        const candSeed = path.join(candDir, "dmterm_log_secret_v1");
        const targetSeed = path.join(targetDir, "dmterm_log_secret_v1");
        if (candSeed !== targetSeed && fsSync.existsSync(candSeed) && !fsSync.existsSync(targetSeed)) {
          await fs.copyFile(candSeed, targetSeed);
        }
      } catch {}
    }

    // If target has no data or target score is lower than best candidate:
    if (bestCandidateCfg && bestCandidateScore > targetScore) {
      if (targetScore >= 0) {
        try {
          await fs.copyFile(targetConfig, `${targetConfig}.backup-${Date.now()}`);
        } catch {}
      }
      await writeConfigFile(bestCandidateCfg);
      try {
        await fs.copyFile(targetConfig, `${targetConfig}.bak`);
      } catch {}
    }
  } catch (err) {
    console.error("migrateLegacyAndCandidateConfigs error:", err);
  }
}

/** Кэш по mtime: повторные readConfigFile без read с диска (persistVaultToConfig и др.). */
let configReadCache = { mtimeMs: NaN, raw: null };

function invalidateConfigReadCache() {
  configReadCache = { mtimeMs: NaN, raw: null };
}

async function readConfigFile() {
  try {
    let t = dmtermPerfNow();
    await migrateLegacyAndCandidateConfigs();
    dmtermPerfLog("readConfig migrateLegacyIfNeeded", dmtermPerfNow() - t);
    const p = configPath();
    let st;
    try {
      st = await fs.stat(p);
    } catch {
      invalidateConfigReadCache();
      return null;
    }
    t = dmtermPerfNow();
    const mtimeMs = Number(st.mtimeMs);
    if (configReadCache.raw != null && configReadCache.mtimeMs === mtimeMs) {
      dmtermPerfLog("readConfig cache hit (no readFile)", dmtermPerfNow() - t, `${(configReadCache.raw.length / 1024).toFixed(1)} KiB`);
      t = dmtermPerfNow();
      const hit = JSON.parse(configReadCache.raw);
      dmtermPerfLog("readConfig JSON.parse", dmtermPerfNow() - t);
      if (hit && typeof hit === "object") return hit;
      invalidateConfigReadCache();
      return null;
    }
    t = dmtermPerfNow();
    const raw = await fs.readFile(p, "utf8");
    dmtermPerfLog("readConfig fs.readFile", dmtermPerfNow() - t, `${(raw.length / 1024).toFixed(1)} KiB`);
    configReadCache = { mtimeMs, raw };
    t = dmtermPerfNow();
    const parsed = JSON.parse(raw);
    dmtermPerfLog("readConfig JSON.parse", dmtermPerfNow() - t);
    if (parsed && typeof parsed === "object") return parsed;
    invalidateConfigReadCache();
    return null;
  } catch {
    invalidateConfigReadCache();
    return null;
  }
}

async function writeConfigFile(cfg) {
  const p = configPath();
  const dir = path.dirname(p);
  await fs.mkdir(dir, { recursive: true });

  // Safety backup before overwriting existing config
  try {
    if (fsSync.existsSync(p)) {
      const existingRaw = await fs.readFile(p, "utf8");
      const existingParsed = JSON.parse(existingRaw);
      if (calculateConfigScore(existingParsed) > 0) {
        await fs.writeFile(`${p}.bak`, existingRaw, "utf8");
      }
    }
  } catch {}

  const tmp = `${p}.tmp`;
  const pretty =
    String(process.env.DMTERM_CONFIG_PRETTY || "").trim() === "1" ||
    /^true$/i.test(String(process.env.DMTERM_CONFIG_PRETTY || "").trim());
  const json = pretty ? JSON.stringify(cfg, null, 2) : JSON.stringify(cfg);
  await fs.writeFile(tmp, json, "utf8");
  await fs.rename(tmp, p);
  invalidateConfigReadCache();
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

/** Async scrypt keeps the Electron main event loop responsive (sync scrypt blocked UI for seconds). */
async function scryptKey(password, saltBuf) {
  const pw = String(password || "");
  const strong = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
  const light = { N: 1 << 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
  try {
    return await scryptAsync(pw, saltBuf, 32, strong);
  } catch {
    return await scryptAsync(pw, saltBuf, 32, light);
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

async function vaultSetup(masterPassword) {
  const salt = crypto.randomBytes(16);
  const key = await scryptKey(masterPassword, salt);
  const payload = JSON.stringify({ v: 2, check: "ok", sessions: {}, creds: {} });
  const enc = aesGcmEncrypt(key, payload);
  vaultBlob = { saltB64: salt.toString("base64"), ...enc };
  vaultState.key = key;
  vaultState.sessions = {};
  vaultState.creds = {};
}

async function vaultUnlock(masterPassword) {
  const tAll = dmtermPerfNow();
  if (!vaultBlob) throw new Error("vault missing");
  const salt = Buffer.from(vaultBlob.saltB64, "base64");
  let t = dmtermPerfNow();
  const key = await scryptKey(masterPassword, salt);
  dmtermPerfLog("vaultUnlock scrypt", dmtermPerfNow() - t);
  t = dmtermPerfNow();
  const txt = aesGcmDecrypt(key, vaultBlob);
  const parsed = JSON.parse(txt);
  dmtermPerfLog("vaultUnlock decrypt+json", dmtermPerfNow() - t);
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
  // Batch in memory once — setCredPassword() re-encrypts + writes full config per call and was very slow.
  try {
    t = dmtermPerfNow();
    const byId = new Map((currentSessions || []).map((s) => [String(s.id || ""), s]));
    const allowed = allowedUserHosts();
    let changed = false;
    for (const [sid, sec] of Object.entries(vaultState.sessions || {})) {
      const s = byId.get(String(sid));
      if (!s || !sec || typeof sec !== "object") continue;

      if (sec.password) {
        const rawUh = normalizeUserHost(s.user, s.host);
        const credUh = resolveVaultCredKey(s, rawUh);
        if (credUh && (!rawUh || allowed.has(rawUh)) && !getCredPassword(credUh)) {
          const k = sha256Hex(credUh);
          vaultState.creds[k] = { userHost: credUh, password: String(sec.password) };
          changed = true;
        }
        // Keep session-scoped password for non-SSH protocols (RDP/VNC/SPICE) so it never disappears if user/host is edited or empty.
        if (!s.kind || s.kind === "ssh") {
          delete sec.password;
          changed = true;
        }
      }

      if (sec.jumpPassword) {
        const jp = String(s.jumpProxy || "").trim();
        const noPort = (jp.split(":")[0] || "").trim();
        if (noPort.includes("@") && allowed.has(noPort) && !getCredPassword(noPort)) {
          const k = sha256Hex(noPort);
          vaultState.creds[k] = { userHost: noPort, password: String(sec.jumpPassword) };
          changed = true;
        }
        delete sec.jumpPassword;
        changed = true;
      }
    }
    if (changed) {
      vaultPersistToBlob();
      void persistVaultToConfig();
    }
    dmtermPerfLog("vaultUnlock migration+creds", dmtermPerfNow() - t);
  } catch {}
  dmtermPerfLog("vaultUnlock total", dmtermPerfNow() - tAll);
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

/** OpenSSH binary: on Windows Electron often has a minimal PATH — use full path. */
function sshExecutable() {
  if (process.platform !== "win32") return "ssh";
  const root = process.env.SystemRoot || "C:\\Windows";
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  const candidates = [
    path.join(root, "System32", "OpenSSH", "ssh.exe"),
    path.join(root, "Sysnative", "OpenSSH", "ssh.exe"),
    path.join(pf, "OpenSSH", "ssh.exe")
  ];
  for (const exe of candidates) {
    try {
      if (fsSync.existsSync(exe)) return exe;
    } catch {
      /* ignore */
    }
  }
  return path.join(root, "System32", "OpenSSH", "ssh.exe");
}

/**
 * Default interactive shell on Windows: never rely on bare "powershell.exe" / PATH (Electron often sets PATH without System32).
 * ERROR_FILE_NOT_FOUND (2) / posix_spawn ENOENT typically mean the executable string was not found.
 */
function windowsShellExecutable() {
  const systemRoot = process.env.SystemRoot || "C:\\Windows";
  /** @type {string[]} */
  const candidates = [];
  const comspec = String(process.env.ComSpec || "").trim();
  if (comspec) candidates.push(comspec);
  candidates.push(
    path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    path.join(systemRoot, "Sysnative", "WindowsPowerShell", "v1.0", "powershell.exe"),
    path.join(systemRoot, "System32", "cmd.exe"),
    path.join(systemRoot, "Sysnative", "cmd.exe")
  );
  for (const exe of candidates) {
    if (!exe) continue;
    try {
      if (fsSync.existsSync(exe)) return exe;
    } catch {
      /* ignore */
    }
  }
  return path.join(systemRoot, "System32", "cmd.exe");
}

/**
 * Автоматический поиск активного SSH_AUTH_SOCK (ssh-agent, gnome-keyring, gcr, systemd),
 * если переменная не попала в process.env GUI-приложения Electron.
 */
function findSshAuthSock() {
  if (process.env.SSH_AUTH_SOCK) {
    try {
      if (fsSync.existsSync(process.env.SSH_AUTH_SOCK)) return process.env.SSH_AUTH_SOCK;
    } catch {}
  }
  if (process.platform === "win32") {
    // Windows OpenSSH использует named pipe \\.\pipe\openssh-ssh-agent автоматически
    return null;
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  if (uid !== null) {
    const candidates = [
      process.env.XDG_RUNTIME_DIR ? path.join(process.env.XDG_RUNTIME_DIR, "ssh-agent.socket") : null,
      process.env.XDG_RUNTIME_DIR ? path.join(process.env.XDG_RUNTIME_DIR, "keyring", "ssh") : null,
      process.env.XDG_RUNTIME_DIR ? path.join(process.env.XDG_RUNTIME_DIR, "gcr", "ssh") : null,
      process.env.XDG_RUNTIME_DIR ? path.join(process.env.XDG_RUNTIME_DIR, "gnupg", "S.gpg-agent.ssh") : null,
      `/run/user/${uid}/ssh-agent.socket`,
      `/run/user/${uid}/keyring/ssh`,
      `/run/user/${uid}/gcr/ssh`,
      `/run/user/${uid}/gnupg/S.gpg-agent.ssh`
    ].filter(Boolean);

    for (const c of candidates) {
      try {
        if (fsSync.existsSync(c)) {
          const st = fsSync.statSync(c);
          if (st.isSocket()) return c;
        }
      } catch {}
    }

    // Поиск по /tmp/ssh-*/agent.*
    try {
      if (fsSync.existsSync("/tmp")) {
        const dirs = fsSync.readdirSync("/tmp").filter((d) => d.startsWith("ssh-"));
        let newestSock = null;
        let newestMtime = 0;
        for (const d of dirs) {
          const dirPath = path.join("/tmp", d);
          try {
            const files = fsSync.readdirSync(dirPath);
            for (const f of files) {
              if (f.startsWith("agent.")) {
                const sockPath = path.join(dirPath, f);
                const st = fsSync.statSync(sockPath);
                if (st.uid === uid && st.isSocket()) {
                  if (st.mtimeMs > newestMtime) {
                    newestMtime = st.mtimeMs;
                    newestSock = sockPath;
                  }
                }
              }
            }
          } catch {}
        }
        if (newestSock) return newestSock;
      }
    } catch {}
  }
  return null;
}

/**
 * Linux/macOS: оставляем окружение как есть, дополняя SSH_AUTH_SOCK при обнаружении агента.
 * Windows: дополняем PATH каталогами System32 / OpenSSH / PowerShell — иначе CreateProcessW error 2 при запуске дочерних процессов из PTY.
 */
function envForPty() {
  let env = { ...process.env };
  const sock = findSshAuthSock();
  if (sock) {
    env.SSH_AUTH_SOCK = sock;
    process.env.SSH_AUTH_SOCK = sock;
  }
  if (process.platform !== "win32") {
    delete env.SSH_ASKPASS;
    delete env.SSH_ASKPASS_REQUIRE;
    return env;
  }
  const systemRoot = process.env.SystemRoot || process.env.systemroot || "C:\\Windows";
  const prefix = [
    path.join(systemRoot, "System32"),
    path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0"),
    path.join(systemRoot, "System32", "OpenSSH"),
    path.join(systemRoot, "Sysnative"),
    path.join(systemRoot, "Sysnative", "WindowsPowerShell", "v1.0"),
    path.join(systemRoot, "Sysnative", "OpenSSH")
  ];
  const basePath = process.env.PATH || process.env.Path || "";
  const merged = [...prefix, basePath].filter(Boolean).join(path.delimiter);
  return {
    ...process.env,
    SystemRoot: systemRoot,
    WINDIR: process.env.WINDIR || systemRoot,
    PATH: merged,
    Path: merged
  };
}

/** tmux из Git / MSYS на Windows; у Electron в PATH часто нет «tmux». */
function windowsTmuxExecutable() {
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  const pfx86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = process.env.LOCALAPPDATA || "";
  const candidates = [
    path.join(pf, "Git", "usr", "bin", "tmux.exe"),
    path.join(pfx86, "Git", "usr", "bin", "tmux.exe"),
    path.join(local, "Programs", "Git", "usr", "bin", "tmux.exe"),
    path.join(pf, "msys64", "usr", "bin", "tmux.exe"),
    path.join(pf, "msys2", "usr", "bin", "tmux.exe")
  ];
  for (const exe of candidates) {
    if (!exe) continue;
    try {
      if (fsSync.existsSync(exe)) return exe;
    } catch {
      /* ignore */
    }
  }
  return "";
}

/** ProxyCommand / ssh_config on Windows: forward slashes reduce parsing issues. */
function sshPathForOption(p) {
  return String(p || "").replace(/\\/g, "/");
}

/** Only quote ProxyCommand argv fragments if needed; extra " around paths breaks CreateProcessW (error 87) on some Win32-OpenSSH builds. */
function sshWinProxyArg(token) {
  const t = String(token || "").trim();
  if (!t) return '""';
  if (/[\s"]/u.test(t)) return `"${t.replace(/"/g, '\\"')}"`;
  return t;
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
  const base = raw || String(fallback || "").trim() || "dmterm";
  const cleaned = base.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 64);
  return cleaned || "dmterm";
}

function allowedUserHosts() {
  const out = new Set();
  for (const s of currentSessions || []) {
    const target = normalizeUserHost(s?.user, s?.host);
    if (target) {
      out.add(target);
      if (s?.kind && s.kind !== "ssh") out.add(`${s.kind}:${target}`);
    }
    if (s?.identityFile) {
      out.add(`key:${path.normalize(s.identityFile)}`);
    }
    const jp = String(s?.jumpProxy || "").trim();
    if (jp) {
      const noPort = (jp.split(":")[0] || "").trim();
      if (noPort.includes("@")) out.add(noPort);
    }
    if (Array.isArray(s?.jumpProxies)) {
      for (const j of s.jumpProxies) {
        if (j?.linkedSessionId) {
          const linked = (currentSessions || []).find((x) => x.id === j.linkedSessionId);
          if (linked) {
            const lh = normalizeUserHost(linked.user, linked.host);
            if (lh) out.add(lh);
          }
        }
        const jh = normalizeUserHost(j?.user, j?.host);
        if (jh) out.add(jh);
      }
    }
  }
  try {
    if (typeof ptySession !== "undefined" && ptySession) {
      for (const s of ptySession.values()) {
        if (s?.user && s?.host) {
          const t = normalizeUserHost(s.user, s.host);
          if (t) out.add(t);
        }
      }
    }
  } catch (_) {}
  return out;
}

function parseUserHostFromPasswordPrompt(buf) {
  const text = stripAnsi(String(buf || "")).trimEnd();
  const lines = text.split(/\r?\n/).map((l) => String(l || "").trim()).filter(Boolean);
  const ln = lines[lines.length - 1] || "";
  if (!ln.endsWith(":")) return "";
  // Strict OpenSSH password prompt matching (supports domain usernames containing '@' and banners glued with '.' before username):
  // e.g. "root@192.168.1.1's password:", "(admin@domain@host) Password:", "логируются.t1-alesnikov@crocs-t-ias's password:"
  const re = /(?:^|[\s(\[\],;!?:]|[^\x00-\x7F]+\.?)([a-zA-Z0-9_\-]+(?:[.\-][a-zA-Z0-9_\-]+)*(?:@[a-zA-Z0-9_\-\.]+)*)@([a-zA-Z0-9_\-\.]+)(?:'s|\))?\s+(?:password|passphrase|пароль)\s*:\s*$/i;
  const m = ln.match(re);
  if (m) {
    return normalizeUserHost(m[1], m[2]);
  }
  // Handle ConPTY wrapping a password prompt across two lines (e.g. "user@host's\npassword:")
  if (lines.length >= 2 && /(?:password|passphrase|пароль)\s*:\s*$/i.test(ln)) {
    const joined = `${lines[lines.length - 2]} ${ln}`;
    const m2 = joined.match(re);
    if (m2) {
      return normalizeUserHost(m2[1], m2[2]);
    }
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

function setCredPassword(userHost, password, opts = {}) {
  if (!vaultState.key) return;
  const uh = String(userHost || "");
  if (!uh) return;
  if (!opts?.allowExplicit && !allowedUserHosts().has(uh)) return;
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
  const text = stripAnsi(String(buf || "")).trimEnd();
  const lines = text.split(/\r?\n/);
  return lines[lines.length - 1]?.trim() || "";
}

function promptSig(kind, buf) {
  const line = promptLineForSig(buf);
  return `${kind}::${line}`.slice(0, 220);
}

function logSshAutoDebug(entry) {
  try {
    const logPath = path.join(app.getPath("userData"), "ssh-auto-debug.log");
    let size = 0;
    try {
      size = fsSync.statSync(logPath).size;
    } catch {}
    if (size > 65536) {
      fsSync.writeFileSync(logPath, "", "utf8");
    }
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n";
    fsSync.appendFileSync(logPath, line, "utf8");
  } catch {}
}

let configWriteQueue = Promise.resolve();

function enqueueConfigWrite(fn) {
  const next = configWriteQueue.then(fn, fn);
  configWriteQueue = next.catch(() => {});
  return next;
}

async function persistVaultToConfig() {
  return enqueueConfigWrite(async () => {
    const cfg = (await readConfigFile()) || { version: 2, groups: [], sessions: [], vault: null };
    cfg.version = 2;
    cfg.vault = vaultBlob || null;
    if (cfg.secrets) delete cfg.secrets;
    await writeConfigFile(cfg);
  });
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
      nodeIntegration: false,
      sandbox: true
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

  win.webContents.on("did-finish-load", () => {
    readConfigFile().then(cfg => {
      if (cfg && typeof cfg.zoomLevel === "number") {
        win.webContents.setZoomLevel(cfg.zoomLevel);
      }
    }).catch(() => {});
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || "http://127.0.0.1:5173";
  if (!app.isPackaged && !process.env.DMTERM_LOAD_DIST) {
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
  // --- Zoom Persistence ---
  const saveZoom = () => {
    try {
      const z = win.webContents.getZoomLevel();
      readConfigFile().then(cfg => {
         const config = cfg || { sessions: [] };
         if (config.zoomLevel !== z) {
           config.zoomLevel = z;
           writeConfigFile(config).catch(() => {});
         }
      }).catch(() => {});
    } catch {}
  };

  win.webContents.on("did-finish-load", () => {
    readConfigFile().then(cfg => {
      if (cfg && typeof cfg.zoomLevel === "number") {
        win.webContents.setZoomLevel(cfg.zoomLevel);
      }
    }).catch(() => {});
  });

  let zoomSaveTimer = null;
  win.webContents.on("zoom-changed", () => {
     clearTimeout(zoomSaveTimer);
     zoomSaveTimer = setTimeout(saveZoom, 1000);
  });

  win.on("close", saveZoom);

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
    if (c === "view:resetZoom") { 
       wc.setZoomLevel(0); 
       readConfigFile().then(cfg => { const c = cfg || { sessions: [] }; c.zoomLevel = 0; writeConfigFile(c).catch(()=>{}); }).catch(()=>{});
       return { ok: true }; 
    }
    if (c === "view:zoomIn") { 
       const z = wc.getZoomLevel() + 0.5; wc.setZoomLevel(z); 
       readConfigFile().then(cfg => { const c = cfg || { sessions: [] }; c.zoomLevel = z; writeConfigFile(c).catch(()=>{}); }).catch(()=>{});
       return { ok: true }; 
    }
    if (c === "view:zoomOut") { 
       const z = wc.getZoomLevel() - 0.5; wc.setZoomLevel(z); 
       readConfigFile().then(cfg => { const c = cfg || { sessions: [] }; c.zoomLevel = z; writeConfigFile(c).catch(()=>{}); }).catch(()=>{});
       return { ok: true }; 
    }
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

/** Читает начало файла: не полагаемся на имя (id_rsa и т.д.), чтобы находить любые PEM/OpenSSH ключи. */
async function fileLooksLikeSshPrivateKey(filePath) {
  try {
    const st = await fs.stat(filePath);
    const maxRead = Math.min(Number(st.size) || 0, 262144);
    if (maxRead < 20) return false;
    const fh = await fs.open(filePath, "r");
    try {
      const buf = Buffer.alloc(maxRead);
      const { bytesRead } = await fh.read(buf, 0, maxRead, 0);
      if (bytesRead < 20) return false;
      let text = buf.subarray(0, bytesRead).toString("utf8");
      text = text.replace(/^\uFEFF/, "");
      const trimmed = text.trim();
      // Открытый ключ OpenSSH одной строкой — не приватный.
      if (/^(?:ssh-rsa|ssh-ed25519|ssh-dss|ecdsa-sha2-nistp\d+)\s+/im.test(trimmed)) return false;
      if (/---- BEGIN SSH2 PUBLIC KEY ----/i.test(text)) return false;
      if (/-----BEGIN PUBLIC KEY-----/m.test(text)) return false;
      if (/^PuTTY-User-Key-File/im.test(trimmed)) return true;
      return (
        /-----BEGIN OPENSSH PRIVATE KEY-----/m.test(text) ||
        /-----BEGIN RSA PRIVATE KEY-----/m.test(text) ||
        /-----BEGIN EC PRIVATE KEY-----/m.test(text) ||
        /-----BEGIN DSA PRIVATE KEY-----/m.test(text) ||
        /-----BEGIN PRIVATE KEY-----/m.test(text) ||
        /-----BEGIN ENCRYPTED PRIVATE KEY-----/m.test(text)
      );
    } finally {
      await fh.close();
    }
  } catch {
    return false;
  }
}

ipcMain.handle("ssh:listIdentityFiles", async () => {
  try {
    const sshDir = path.join(realUserHomeDir(), ".ssh");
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
        // Симлинк на ключ (часто id_rsa -> …) даёт isFile() === false у Dirent — не пропускаем.
        if (!e || (!e.isFile() && !e.isSymbolicLink())) continue;
        const name = String(e.name || "");
        if (!name || name.startsWith(".")) continue;
        if (deny.has(name)) continue;
        const nl = name.toLowerCase();
        if (nl.endsWith(".pub") || nl.endsWith(".pub.pem")) continue;
        const p = path.join(sshDir, name);
        const st = await fs.stat(p);
        if (!st.isFile()) continue;
        if (st.size < 64 || st.size > 2 * 1024 * 1024) continue;
        // eslint-disable-next-line no-await-in-loop -- в ~/.ssh обычно мало файлов
        if (!(await fileLooksLikeSshPrivateKey(p))) continue;
        out.push({ path: p, name });
      } catch {}
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, files: out, dir: sshDir };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("ssh:generateKey", async (_e, { keyName, keyType = "ed25519", passphrase = "" }) => {
  try {
    const sshDir = path.join(realUserHomeDir(), ".ssh");
    if (!fsSync.existsSync(sshDir)) {
      await fs.mkdir(sshDir, { recursive: true, mode: 0o700 });
    }
    const cleanName = (keyName || "").trim().replace(/[\\/]/g, "") || `id_${keyType}_dmterm`;
    const targetKeyPath = path.join(sshDir, cleanName);
    if (fsSync.existsSync(targetKeyPath)) {
      return { ok: false, error: `Файл ключа «${cleanName}» уже существует.` };
    }
    const { execFile } = require("node:child_process");
    const type = keyType === "rsa" ? "rsa" : "ed25519";
    const args = ["-t", type, "-N", passphrase || "", "-f", targetKeyPath, "-C", "dmterm"];
    if (type === "rsa") {
      args.push("-b", "3072");
    }
    await new Promise((resolve, reject) => {
      execFile("ssh-keygen", args, (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr || err.message));
        resolve({ stdout });
      });
    });
    return { ok: true, path: targetKeyPath, name: cleanName };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("ssh:readPublicKey", async (_e, { keyPath }) => {
  try {
    const pubPath = `${keyPath}.pub`;
    if (!fsSync.existsSync(pubPath)) {
      return { ok: false, error: "Файл открытого ключа (.pub) не найден." };
    }
    const content = await fs.readFile(pubPath, "utf8");
    return { ok: true, content: content.trim() };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("ssh:pickIdentityFile", async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
    const sshDir = path.join(realUserHomeDir(), ".ssh");
    // Без filters: на Linux/GTK набор «Все файлы» + * всё ещё скрывает файлы без суффикса (id_rsa и т.д.).
    const result = await dialog.showOpenDialog(win || undefined, {
      defaultPath: fsSync.existsSync(sshDir) ? sshDir : realUserHomeDir(),
      properties: ["openFile", "showHiddenFiles"]
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, error: "cancelled" };
    return { ok: true, path: result.filePaths[0] };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const wins = BrowserWindow.getAllWindows();
    if (wins.length > 0) {
      const win = wins[0];
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on("window-all-closed", () => {
  disposeAllPtyProcesses();
  if (process.platform !== "darwin") {
    app.quit();
    setTimeout(() => {
      process.exit(0);
    }, 500).unref();
  }
});

app.on("before-quit", () => {
  disposeAllPtyProcesses();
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

ipcMain.handle("transfer:export", async (_evt, { data, defaultName, password }) => {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
    const defaultPath = path.join(realUserHomeDir(), defaultName || "dmterm-export.json");
    const result = await dialog.showSaveDialog(win || undefined, {
      defaultPath,
      filters: [{ name: "JSON", extensions: ["json"] }]
    });
    if (result.canceled || !result.filePath) return { ok: false, error: "cancelled" };
    let contentToSave;
    if (password && typeof password === "string" && password.trim().length > 0) {
      const salt = crypto.randomBytes(16);
      const iv = crypto.randomBytes(12);
      const key = crypto.scryptSync(password.trim(), salt, 32);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const jsonStr = JSON.stringify(data);
      const ciphertext = Buffer.concat([cipher.update(jsonStr, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      const envelope = {
        kind: "dmterm-encrypted-export",
        version: 1,
        salt: salt.toString("base64"),
        iv: iv.toString("base64"),
        tag: tag.toString("base64"),
        ciphertext: ciphertext.toString("base64")
      };
      contentToSave = JSON.stringify(envelope, null, 2);
    } else {
      contentToSave = JSON.stringify(data, null, 2);
    }
    await fs.writeFile(result.filePath, contentToSave, "utf8");
    return { ok: true, path: result.filePath };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("transfer:import", async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
    const sshDir = path.join(realUserHomeDir(), ".ssh");
    const defaultFile = path.join(sshDir, "config");
    // Без filters: на Linux (xdg-desktop-portal / KDE) иначе часто активен «*.json» и скрыт ~/.ssh/config.
    const result = await dialog.showOpenDialog(win || undefined, {
      defaultPath: fsSync.existsSync(defaultFile) ? defaultFile : fsSync.existsSync(sshDir) ? sshDir : realUserHomeDir(),
      properties: ["openFile", "showHiddenFiles"]
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, error: "cancelled" };
    const filePath = result.filePaths[0];
    const raw = await fs.readFile(filePath, "utf8");
    const trimmed = raw.trim();

    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.kind === "dmterm-encrypted-export") {
          return { ok: true, path: filePath, encrypted: true, envelope: parsed };
        }
        const data = Array.isArray(parsed) ? { sessions: parsed } : parsed;
        return { ok: true, path: filePath, data };
      } catch {
        /* не JSON — пробуем как OpenSSH */
      }
    }

    const sessions = parseOpenSshConfigForImport(raw, realUserHomeDir());
    if (sessions.length > 0) {
      return { ok: true, path: filePath, data: { sessions } };
    }

    return { ok: false, error: "unknown_format", path: filePath };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("transfer:decryptExport", async (_evt, { envelope, password }) => {
  try {
    if (!envelope || envelope.kind !== "dmterm-encrypted-export") {
      return { ok: false, error: "Неверный формат зашифрованного файла" };
    }
    const salt = Buffer.from(envelope.salt, "base64");
    const iv = Buffer.from(envelope.iv, "base64");
    const tag = Buffer.from(envelope.tag, "base64");
    const ciphertext = Buffer.from(envelope.ciphertext, "base64");
    const key = crypto.scryptSync(String(password || "").trim(), salt, 32);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const parsed = JSON.parse(decrypted.toString("utf8"));
    const data = Array.isArray(parsed) ? { sessions: parsed } : parsed;
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: "Неверный пароль для расшифровки файла" };
  }
});

ipcMain.handle("transfer:importSshConfig", async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
    const sshDir = path.join(realUserHomeDir(), ".ssh");
    const defaultFile = path.join(sshDir, "config");
    const result = await dialog.showOpenDialog(win || undefined, {
      title: "Импорт файла SSH",
      defaultPath: fsSync.existsSync(defaultFile) ? defaultFile : fsSync.existsSync(sshDir) ? sshDir : realUserHomeDir(),
      properties: ["openFile", "showHiddenFiles"]
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, error: "cancelled" };
    const filePath = result.filePaths[0];
    const raw = await fs.readFile(filePath, "utf8");
    const sessions = parseOpenSshConfigForImport(raw, realUserHomeDir());
    if (sessions.length === 0) {
      return { ok: false, error: "no_hosts", path: filePath };
    }
    return { ok: true, path: filePath, sessions };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("transfer:importCsv", async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
    const result = await dialog.showOpenDialog(win || undefined, {
      title: "Импорт хостов из CSV",
      filters: [
        { name: "CSV / Текстовые файлы (*.csv, *.txt)", extensions: ["csv", "txt"] },
        { name: "Все файлы (*.*)", extensions: ["*"] }
      ],
      properties: ["openFile"]
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, error: "cancelled" };
    const filePath = result.filePaths[0];
    const raw = await fs.readFile(filePath, "utf8");
    return { ok: true, path: filePath, content: raw };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("app:perfFlags", async () => {
  const perf = dmtermPerfEnabled();
  return { perf, mainPerfLogPath: perf ? dmtermPerfLogFilePath() : undefined };
});

ipcMain.handle("config:load", async () => {
  const t0 = dmtermPerfNow();
  const cfg = (await readConfigFile()) || { version: 2, groups: [], sessions: [], vault: null };
  const groups = Array.isArray(cfg.groups) ? cfg.groups : [];
  const sessions = Array.isArray(cfg.sessions) ? cfg.sessions : [];
  currentSessions = sessions;
  vaultBlob =
    cfg.vault && typeof cfg.vault === "object" && cfg.vault.saltB64 && cfg.vault.ivB64 && cfg.vault.tagB64 && cfg.vault.dataB64
      ? cfg.vault
      : null;

  // Legacy v1 secrets: не расшифровываем при каждом старте (было очень долго на больших конфигах).
  // Флаг «импорт возможен» достаточно по наличию ключа; расшифровка — при создании vault, если понадобится.
  /** @type {Record<string, any>} */
  const legacySecrets = cfg.secrets && typeof cfg.secrets === "object" ? cfg.secrets : {};
  const legacyImportAvailable =
    !vaultExists() &&
    Object.keys(legacySecrets).length > 0 &&
    !!safeStorage?.isEncryptionAvailable?.();

  dmtermPerfLog("config:load IPC total", dmtermPerfNow() - t0, `sessions=${sessions.length} groups=${groups.length}`);

  return {
    ok: true,
    groups,
    sessions,
    workspaces: Array.isArray(cfg.workspaces) ? cfg.workspaces : [],
    uiState: cfg.uiState && typeof cfg.uiState === "object" ? cfg.uiState : {},
    vault: {
      exists: vaultExists(),
      unlocked: vaultUnlocked(),
      legacyImportAvailable
    }
  };
});

ipcMain.handle("config:save", async (_evt, payload) => {
  const { groups, sessions, workspaces, uiState } = payload || {};
  const tIpc = dmtermPerfNow();
  try {
    const nextGroups = Array.isArray(groups) ? groups.filter((x) => typeof x === "string") : [];
    const nextSessions = Array.isArray(sessions) ? sessions : [];
    currentSessions = nextSessions;

    let t = dmtermPerfNow();
    const cleanSessions = nextSessions.map((s) => {
      const out = { ...s };
      delete out.password;
      delete out.jumpPassword;
      delete out.privateKey;
      return out;
    });
    dmtermPerfLog("config:save strip+map sessions", dmtermPerfNow() - t, `n=${cleanSessions.length}`);

    // IMPORTANT: Do NOT derive vault secrets from renderer session objects here.
    // Renderer may not have secrets hydrated (or may intentionally omit them),
    // and we must not accidentally wipe secrets for other sessions.
    // But if a session is deleted, we should also delete its secrets (when vault is unlocked).
    t = dmtermPerfNow();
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
    dmtermPerfLog("config:save vault prune", dmtermPerfNow() - t);

    t = dmtermPerfNow();
    await enqueueConfigWrite(async () => {
      const existingCfg = (await readConfigFile()) || {};
      const cfg = {
        ...existingCfg,
        version: 2,
        groups: nextGroups,
        sessions: cleanSessions,
        vault: vaultBlob || null
      };
      if (workspaces !== undefined) {
        cfg.workspaces = Array.isArray(workspaces) ? workspaces : [];
      }
      if (uiState !== undefined && typeof uiState === "object") {
        cfg.uiState = { ...(existingCfg.uiState || {}), ...uiState };
      }
      await writeConfigFile(cfg);
    });
    dmtermPerfLog("config:save writeConfigFile", dmtermPerfNow() - t);
    dmtermPerfLog("config:save IPC total", dmtermPerfNow() - tIpc);
    return { ok: true, vault: { exists: vaultExists(), unlocked: vaultUnlocked() } };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("config:saveWorkspaces", async (_evt, workspaces) => {
  try {
    const existingCfg = (await readConfigFile()) || { version: 2, groups: [], sessions: [] };
    existingCfg.workspaces = Array.isArray(workspaces) ? workspaces : [];
    await writeConfigFile(existingCfg);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

let uiStateSaveTimer = null;
let pendingUiStatePatch = {};
ipcMain.handle("config:saveUiState", async (_evt, patch) => {
  try {
    if (!patch || typeof patch !== "object") return { ok: true };
    pendingUiStatePatch = { ...pendingUiStatePatch, ...patch };
    if (!uiStateSaveTimer) {
      uiStateSaveTimer = setTimeout(async () => {
        uiStateSaveTimer = null;
        try {
          const toSave = pendingUiStatePatch;
          pendingUiStatePatch = {};
          const existingCfg = (await readConfigFile()) || { version: 2, groups: [], sessions: [] };
          existingCfg.uiState = {
            ...(existingCfg.uiState && typeof existingCfg.uiState === "object" ? existingCfg.uiState : {}),
            ...toSave
          };
          await writeConfigFile(existingCfg);
        } catch {}
      }, 150);
    }
    return { ok: true };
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
    await vaultSetup(password);
    const cfg = (await readConfigFile()) || { version: 2, groups: [], sessions: [], vault: null };
    cfg.version = 2;
    cfg.vault = vaultBlob;
    // Drop legacy secrets field if present.
    if (cfg.secrets) delete cfg.secrets;
    await writeConfigFile(cfg);
    return { ok: true, exists: true, unlocked: true };
  } catch (e) {
    vaultBlob = null;
    vaultLock();
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("vault:unlock", async (_evt, { password }) => {
  try {
    if (!vaultExists()) return { ok: false, error: "vault missing" };
    await vaultUnlock(password);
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
    const oldKey = await scryptKey(oldPassword, Buffer.from(vaultBlob.saltB64, "base64"));
    if (!vaultState.key || oldKey.length !== vaultState.key.length || !crypto.timingSafeEqual(vaultState.key, oldKey)) {
      return { ok: false, error: "bad old password" };
    }
    const next = String(newPassword || "");
    if (next.length < 4) return { ok: false, error: "password too short" };
    const newSalt = crypto.randomBytes(16);
    const newKey = await scryptKey(next, newSalt);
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

function resolveVaultCredKey(s, explicitTargetUserHost) {
  const raw = String(explicitTargetUserHost || "") || (s ? normalizeUserHost(s.user, s.host) : "");
  if (!raw) return "";
  const kind = s?.kind && s.kind !== "ssh" ? String(s.kind) : "";
  if (kind && !raw.startsWith(`${kind}:`)) return `${kind}:${raw}`;
  return raw;
}

ipcMain.handle("vault:getSessionSecrets", async (_evt, { sessionId, targetUserHost, jumpUserHost, jumpUserHosts }) => {
  if (!vaultUnlocked()) return { ok: false, error: "locked" };
  const sec = getSessionSecrets(sessionId) || {};
  const s = (currentSessions || []).find((x) => String(x?.id || "") === String(sessionId || ""));
  const targetUH = resolveVaultCredKey(s, targetUserHost);
  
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

  const idKey = s?.identityFile ? `key:${path.normalize(s.identityFile)}` : "";
  const keyPass = sec.keyPassphrase || (idKey ? getCredPassword(idKey) : "") || "";

  return {
    ok: true,
    secrets: {
      password: sec?.password || (targetUH ? getCredPassword(targetUH) : "") || "",
      jumpPassword: (jumpUH ? getCredPassword(jumpUH) : "") || "",
      jumpPasswords: jpRecords,
      privateKey: sec?.privateKey || "",
      keyPassphrase: keyPass
    }
  };
});

ipcMain.handle("vault:setSessionSecrets", async (_evt, { sessionId, password, jumpPassword, jumpPasswords, privateKey, keyPassphrase, targetUserHost, userHost, jumpUserHost }) => {
  try {
    if (!vaultUnlocked()) return { ok: false, error: "locked" };
    if (!sessionId) return { ok: false, error: "missing sessionId" };
    const s = (currentSessions || []).find((x) => String(x?.id || "") === String(sessionId || ""));
    const effectiveTargetUserHost = targetUserHost || userHost;
    const targetUH = resolveVaultCredKey(s, effectiveTargetUserHost);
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
      if (p) next.password = p;
      else delete next.password;
      if (targetUH) setCredPassword(targetUH, p, { allowExplicit: Boolean(effectiveTargetUserHost) });
    }
    if (jumpPassword !== undefined) {
      const p = String(jumpPassword || "");
      if (jumpUH) setCredPassword(jumpUH, p);
    }
    if (Array.isArray(jumpPasswords)) {
      for (const jp of jumpPasswords) {
        if (jp.userHost && jp.password !== undefined) {
          const jpw = String(jp.password);
          if (jpw || jp.explicitClear === true) {
            setCredPassword(jp.userHost, jpw);
          }
        }
      }
    }
    if (privateKey !== undefined) {
      const k = String(privateKey || "");
      if (k) next.privateKey = k;
      else delete next.privateKey;
    }
    if (keyPassphrase !== undefined) {
      const kp = String(keyPassphrase || "");
      if (kp) {
        next.keyPassphrase = kp;
        if (s?.identityFile) {
          setCredPassword(`key:${path.normalize(s.identityFile)}`, kp);
        }
      } else {
        delete next.keyPassphrase;
        if (s?.identityFile) {
          setCredPassword(`key:${path.normalize(s.identityFile)}`, "");
        }
      }
    }
    if (!next.password && !next.privateKey && !next.keyPassphrase) {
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
  const tPty = dmtermPerfNow();
  const { cols, rows, session } = req;
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const shell = process.platform === "win32" ? windowsShellExecutable() : (process.env.SHELL || "/bin/bash");
  const ptyEnv = envForPty();

  /** @type {string} */
  let file = shell;
  /** @type {string[]} */
  let args = [];
  /** @type {boolean} */
  let localTmuxWindowsFallback = false;
  /** @type {boolean} */
  let sshMissingWin = false;

  if (session?.kind === "local" && session?.useTmux) {
    if (process.platform === "win32") {
      const tmuxExe = windowsTmuxExecutable();
      if (tmuxExe) {
        file = tmuxExe;
        args = ["new", "-A", "-s", sanitizeTmuxName(session?.tmuxSession, "dmterm_local")];
      } else {
        file = shell;
        args = [];
        localTmuxWindowsFallback = true;
      }
    } else {
      file = "tmux";
      args = ["new", "-A", "-s", sanitizeTmuxName(session?.tmuxSession, "dmterm_local")];
    }
  } else if (session?.kind === "ssh") {
    const sshExe = sshExecutable();
    if (process.platform === "win32" && !fsSync.existsSync(sshExe)) {
      sshMissingWin = true;
      file = shell;
      args = [];
    } else {
      file = sshExe;
      args = [];
      // Без этого на многих Linux-клиентах ssh долго «висит» на GSSAPI/Kerberos, хотя вход только по ключу/паролю.
      if (process.platform !== "win32") {
        args.push("-o", "GSSAPIAuthentication=no");
      }
      if (session.port) args.push("-p", String(session.port));
      if (session.authType !== "agent" && session.identityFile) {
        args.push("-i", session.identityFile);
      }

      // --- NEW MULTI-JUMP LOGIC ---
      const jumpProxies = Array.isArray(session.jumpProxies) && session.jumpProxies.length > 0 
        ? session.jumpProxies 
        : (() => {
            // legacy fallback
            const jpStr = String(session.jumpProxy || "").trim();
            if (!jpStr) return [];
            const parts = jpStr.split(",").map(x => x.trim()).filter(Boolean);
            return parts.map(p => {
              const parsed = parseUserHostPort(p);
              return { host: parsed.host, port: parsed.port, user: (parsed.userHost.split("@")[0] || ""), identityFile: session.jumpIdentityFile };
            });
          })();

      if (jumpProxies.length > 0) {
        // Collect all jump connection strings for the -J argument
        const jList = jumpProxies.map(j => {
            const uh = j.user ? `${j.user}@${j.host}` : j.host;
            return `${uh}:${j.port || 22}`;
        }).join(",");
        
        // Collect all explicit identity files used by jumps and append as -i (OpenSSH will try them all)
        for (const j of jumpProxies) {
          if (j.identityFile) args.push("-i", j.identityFile);
        }

        // Apply jump routing
        if (process.platform === "win32" && jumpProxies.length === 1) {
          // Windows fails -J natively if ssh.exe is missing from PATH, so we attempt ProxyCommand for single hops
          const singleJ = jumpProxies[0];
          const s = sshWinProxyArg(path.normalize(sshExe));
          const uh = sshWinProxyArg(singleJ.user ? `${singleJ.user}@${singleJ.host}` : singleJ.host);
          let proxyCmd = `${s} `;
          if (singleJ.identityFile) proxyCmd += `-i ${sshWinProxyArg(path.normalize(singleJ.identityFile))} `;
          proxyCmd += `-p ${singleJ.port || 22} -W %h:%p ${uh}`;
          args.push("-o", `ProxyCommand=${proxyCmd}`);
        } else {
          args.push("-J", jList);
        }
      }
      // --- END MULTI-JUMP LOGIC ---

      const localForwards = Array.isArray(session.localForwardsList) && session.localForwardsList.length > 0
        ? session.localForwardsList.map(f => `${f.localPort}:${f.remoteHost}:${f.remotePort}`)
        : String(session.localForwards || "").split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
      
      for (const p of localForwards) args.push("-L", p);
      if (session.dynamicForward) {
        const dfs = String(session.dynamicForward).split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
        for (const d of dfs) args.push("-D", d);
      }
      if (session.forwardAgent) args.push("-A");
      const aliveInterval = session.serverAliveInterval || session.globalServerAliveInterval || 60;
      args.push("-o", `ServerAliveInterval=${aliveInterval}`);
      const aliveCountMax = session.serverAliveCountMax ?? 3;
      args.push("-o", `ServerAliveCountMax=${aliveCountMax}`);
      if (session.forwardX11) args.push("-X");
      if (session.forwardX11Trusted) args.push("-Y");
      if (session.user) {
        args.push("-l", String(session.user));
      }
      args.push(session.host);
      if (session.useTmux) {
        args.push("-tt");
        const tn = sanitizeTmuxName(session?.tmuxSession, session?.id ? `dmterm_${String(session.id).slice(0, 8)}` : "dmterm");
        // sh -lc грузил login-profile дважды; bash -l в fallback — ещё раз. Оставляем sh -c и обычный bash для быстрее до prompt.
        args.push(
          `sh -c 'command -v tmux >/dev/null 2>&1 && exec tmux new -A -s ${tn} || { echo \"DMTerm: tmux not installed on this host (apt install tmux)\"; exec /bin/bash; }'`
        );
      } else if (session.command) {
        args.push(session.command);
      }
    }
  }

  /** @type {import('node-pty').IPty} */
  let p;
  try {
    p = pty.spawn(file, args, {
      name: "xterm-256color",
      cols: cols || 120,
      rows: rows || 30,
      cwd: realUserHomeDir(),
      env: ptyEnv
    });
  } catch (e) {
    const isLocalTmuxMiss =
      session?.kind === "local" &&
      session?.useTmux &&
      process.platform !== "win32" &&
      String(file || "").toLowerCase() === "tmux";
    if (isLocalTmuxMiss) {
      p = pty.spawn(shell, [], {
        name: "xterm-256color",
        cols: cols || 120,
        rows: rows || 30,
        cwd: realUserHomeDir(),
        env: ptyEnv
      });
      for (const w of BrowserWindow.getAllWindows()) {
        w.webContents.send("app:warn", { kind: "tmux", message: "tmux не найден: открылся обычный shell" });
      }
    } else {
      const winSshHint =
        process.platform === "win32"
          ? `\r\nУстановите компонент «Клиент OpenSSH» (Параметры → Приложения → Дополнительные компоненты) или проверьте файл:\r\n${path.join(
              process.env.SystemRoot || "C:\\Windows",
              "System32",
              "OpenSSH",
              "ssh.exe"
            )}\r\n`
          : "\r\n";
      const msg =
        session?.kind === "ssh"
          ? `DMTerm: не удалось запустить SSH: ${e?.message || e}${winSshHint}`
          : `${e?.message || e}\r\n`;
      console.error("pty:start failed", file, args, e);
      p = pty.spawn(shell, [], {
        name: "xterm-256color",
        cols: cols || 120,
        rows: rows || 30,
        cwd: realUserHomeDir(),
        env: ptyEnv
      });
      try {
        p.write(`\x1b[31m${msg}\x1b[0m`);
      } catch (_) {
        /* ignore */
      }
      for (const w of BrowserWindow.getAllWindows()) {
        w.webContents.send("app:warn", {
          kind: "pty",
          message: `Не удалось запустить процесс: ${String(e?.message || e).slice(0, 180)}`
        });
      }
    }
  }

  if (localTmuxWindowsFallback) {
    for (const w of BrowserWindow.getAllWindows()) {
      w.webContents.send("app:warn", {
        kind: "tmux",
        message: "Локальный tmux на Windows не найден (Git/MSYS). Установите tmux или откройте обычный shell."
      });
    }
  }
  if (sshMissingWin) {
    const hint = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "ssh.exe");
    const msg = `DMTerm: не найден ssh.exe. Включите компонент «Клиент OpenSSH» в параметрах Windows.\r\nОжидаемый путь: ${hint}\r\n`;
    try {
      p.write(`\x1b[31m${msg}\x1b[0m`);
    } catch {}
    for (const w of BrowserWindow.getAllWindows()) {
      w.webContents.send("app:warn", { kind: "pty", message: "На этой системе не найден OpenSSH (ssh.exe)." });
    }
  }

  ptys.set(id, p);
  ptyAuto.set(id, {});
  ptySession.set(id, session || null);

  const logSessionId = session?.id || "local";
  const logSessionName = session?.name || session?.host || (session?.kind === "local" ? "Локальный терминал" : "Сессия");
  const logHost = session?.host || "localhost";
  const logUser = session?.user || "";
  const logStartTime = Date.now();

  ptyLogs.set(id, {
    id: `${logSessionId}_${logStartTime}`,
    sessionId: logSessionId,
    sessionName: logSessionName,
    host: logHost,
    user: logUser,
    startTime: logStartTime,
    chunks: []
  });

  p.onData((data) => {
    const al = ptyLogs.get(id);
    if (al) {
      al.chunks.push(data);
      if (al.chunks.length > 25000) {
        al.chunks.shift();
      }
    }

    // Auto-auth for SSH using vault secrets (after master password unlock).
    // Note: NEVER use `return` here as it would bypass forwarding data to the UI terminal!
    try {
      if (session?.kind === "ssh" && session.id && (vaultUnlocked() || Boolean(session?.password))) {
        const st = ptyAuto.get(id) || {};
        if (!st.authComplete) {
          const text = String(data || "");
          const cleanText = stripAnsi(text);
          const hasJump = Boolean(session?.jumpProxy || (Array.isArray(session?.jumpProxies) && session.jumpProxies.length > 0));
          const looksLikePwPrompt = /(password|passphrase|пароль)\s*:\s*$/i.test(cleanText.trimEnd());
          const looksLikeShellReady =
            /last login:|\b(welcome to|ubuntu|debian|centos|rocky|alma|fedora|alpine|freebsd|arch)\b/i.test(cleanText) ||
            /(?:^|\r?\n)[^\r\n]*[@:][^\r\n]*[$#%>]\s*$/.test(cleanText);

          // If shell session is active (sshd banner, prompt), complete auth and disable auto-auth permanently.
          if (looksLikeShellReady && !looksLikePwPrompt && !(hasJump && !st.jumpAuthed)) {
            st.authComplete = true;
            st.buf = "";
            ptyAuto.set(id, st);
            logSshAutoDebug({
              event: "authComplete",
              sessionId: session.id,
              hasJump,
              jumpAuthed: Boolean(st.jumpAuthed),
              tail: cleanText.slice(-140)
            });
          } else {
            const nextBuf = `${st.buf || ""}${text}`.slice(-4096);
            st.buf = nextBuf;

            // Accept host key prompt automatically (best-effort).
            if (!st.sentHostKey && /are you sure you want to continue connecting/i.test(nextBuf)) {
              st.sentHostKey = true;
              ptyAuto.set(id, st);
              p.write("yes\n");
            }

            const promptLine = promptLineForSig(nextBuf);

            // Check 1: Key passphrase prompt (e.g. "Enter passphrase for key '...':" or "Passphrase for key ...:")
            const isPassphrase = /(?:passphrase for (?:key )?|пароль для ключа|enter passphrase)/i.test(promptLine);
            if (isPassphrase && promptLine.endsWith(":")) {
              const keyMatch = promptLine.match(/(?:passphrase for (?:key )?|пароль для ключа )['"]?([^'":\r\n]+)['"]?\s*:\s*$/i);
              const rawKeyPath = keyMatch ? keyMatch[1].trim() : (session.identityFile || "");
              const keySig = rawKeyPath ? `key:${path.normalize(rawKeyPath)}` : (session.identityFile ? `key:${path.normalize(session.identityFile)}` : "");
              const sec = vaultState.sessions?.[session.id] || {};
              const passphrase =
                session.keyPassphrase ||
                sec.keyPassphrase ||
                (keySig ? getCredPassword(keySig) : "") ||
                sec.password ||
                "";

              const sigKey = keySig || `key:${session.id}`;
              const sig = promptSig(sigKey, promptLine);
              const lastSig = st.lastPromptSigByKind?.[sigKey] || "";
              st.attemptCounts = st.attemptCounts || {};
              const attempts = st.attemptCounts[sigKey] || 0;

              if (passphrase && attempts < 2 && lastSig !== sig) {
                st.lastPromptSigByKind = { ...(st.lastPromptSigByKind || {}), [sigKey]: sig };
                st.attemptCounts[sigKey] = attempts + 1;
                st.awaitingPw = false;
                st.pwBuf = "";
                st.currentUserHost = "";
                st.buf = "";
                ptyAuto.set(id, st);
                p.write(`${passphrase}\r`);
                for (const w of BrowserWindow.getAllWindows()) {
                  w.webContents.send("ssh:autoPassword", { ptyId: id, userHost: rawKeyPath || "key" });
                }
              } else {
                ptyAuto.set(id, st);
              }
            } else if (/(password|пароль)\s*:\s*$/i.test(promptLine)) {
              // Check 2: Password prompt: parse wrapped/single-line "user@host's password:" and NEVER send target creds to a jump host
              const configuredJumpUserHosts = [];
              if (Array.isArray(session?.jumpProxies)) {
                for (const j of session.jumpProxies) {
                  const jUh = normalizeUserHost(j?.user, j?.host);
                  if (jUh) configuredJumpUserHosts.push(jUh);
                }
              }
              if (configuredJumpUserHosts.length === 0 && session?.jumpProxy) {
                const parts = String(session.jumpProxy).split(",").map((x) => x.trim()).filter(Boolean);
                for (const part of parts) {
                  const noPort = (part.split(":")[0] || "").trim();
                  if (noPort.includes("@")) configuredJumpUserHosts.push(noPort);
                }
              }

              let userHost = parseUserHostFromPasswordPrompt(nextBuf);
              if (!userHost) {
                if (!hasJump || st.jumpAuthed) {
                  if (session?.user && session?.host) {
                    userHost = normalizeUserHost(session.user, session.host);
                  }
                } else {
                  userHost = configuredJumpUserHosts[0] || "";
                }
              }
              if (!userHost) {
                st.currentUserHost = "";
                st.awaitingPw = false;
                st.pwBuf = "";
                ptyAuto.set(id, st);
              } else {
                st.currentUserHost = userHost;
                st.awaitingPw = true;
                st.pwBuf = "";

                const targetUserHost = normalizeUserHost(session?.user, session?.host);
                const matchesJumpHop = configuredJumpUserHosts.some((jUh) => jUh.toLowerCase() === userHost.toLowerCase());
                const isTargetPrompt =
                  (!targetUserHost || userHost.toLowerCase() === targetUserHost.toLowerCase()) &&
                  !(matchesJumpHop && userHost.toLowerCase() !== targetUserHost.toLowerCase());
                if (isTargetPrompt) st.jumpAuthed = true;

                let pw = "";
                let pwSource = "none";
                if (isTargetPrompt) {
                  if (session?.password) {
                    pw = session.password;
                    pwSource = "session.password";
                  }
                  if (!pw && session?.id && vaultState.sessions?.[session.id]?.password) {
                    pw = vaultState.sessions[session.id].password;
                    pwSource = "vault.session";
                  }
                }
                if (!pw) {
                  pw = getCredPassword(userHost);
                  if (pw) pwSource = "vault.cred";
                }
                if (!pw) {
                  const lowerUh = userHost.toLowerCase();
                  for (const val of Object.values(vaultState.creds || {})) {
                    if (val && typeof val === "object" && val.userHost && val.userHost.toLowerCase() === lowerUh && val.password) {
                      pw = val.password;
                      pwSource = "vault.cred.ci";
                      break;
                    }
                  }
                }
                if (!pw && !isTargetPrompt) {
                  // Jump host prompt: look up password from matching saved SSH session or jumpPassword, NEVER non-SSH/RDP or target session.password!
                  const lowerUh = userHost.toLowerCase();
                  for (const s of (currentSessions || [])) {
                    if (s?.kind && s.kind !== "ssh") continue;
                    const sUh = normalizeUserHost(s?.user, s?.host).toLowerCase();
                    if (sUh === lowerUh) {
                      pw = s?.password || (s?.id ? vaultState.sessions?.[s.id]?.password : "") || "";
                      if (pw) {
                        pwSource = "ssh.session";
                        break;
                      }
                    }
                  }
                  if (!pw && session?.id && vaultState.sessions?.[session.id]?.jumpPassword) {
                    pw = vaultState.sessions[session.id].jumpPassword;
                    pwSource = "vault.jumpPassword";
                  }
                }

                const sigKey = `cred:${userHost}`;
                const sig = promptSig(sigKey, promptLine);
                const lastSig = st.lastPromptSigByKind?.[sigKey] || "";
                st.attemptCounts = st.attemptCounts || {};
                const attempts = st.attemptCounts[sigKey] || 0;

                const sent = Boolean(pw && attempts < 1 && lastSig !== sig);
                console.log("[ssh-auto]", { userHost, isTargetPrompt, hasPw: Boolean(pw), source: pwSource, attempts });
                logSshAutoDebug({
                  event: "prompt",
                  sessionId: session.id,
                  promptLine: promptLine.slice(0, 140),
                  userHost,
                  isTargetPrompt,
                  hasPw: Boolean(pw),
                  source: pwSource,
                  attempts,
                  hasJump,
                  jumpAuthed: Boolean(st.jumpAuthed),
                  sent
                });

                if (sent) {
                  st.lastPromptSigByKind = { ...(st.lastPromptSigByKind || {}), [sigKey]: sig };
                  st.attemptCounts[sigKey] = attempts + 1;
                  st.lastAutoCredUserHost = userHost;
                  st.awaitingPw = false;
                  st.pwBuf = "";
                  st.currentUserHost = "";
                  st.buf = "";
                  ptyAuto.set(id, st);
                  p.write(`${pw}\r`);
                  for (const w of BrowserWindow.getAllWindows()) {
                    w.webContents.send("ssh:autoPassword", { ptyId: id, userHost });
                  }
                } else {
                  ptyAuto.set(id, st);
                }
              }
            }

            // On auth failure, reset prompt state (keep attemptCounts so we don't loop) without deleting saved Vault credentials.
            if (/permission denied/i.test(text)) {
              st.lastAutoCredUserHost = "";
              st.lastPromptSigByKind = {};
              st.currentUserHost = "";
              st.awaitingPw = false;
              st.pwBuf = "";
              st.buf = "";
              ptyAuto.set(id, st);
            }

            ptyAuto.set(id, st);
          }
        }
      }
    } catch {}

    // Surface tmux fallback hint as a toast and track tail for disconnect detection.
    try {
      const txt = String(data || "");
      const prevTail = ptyLastTail.get(id) || "";
      const nextTail = (prevTail + txt).slice(-512);
      ptyLastTail.set(id, nextTail);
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
  p.onExit((ev) => {
    teardownPty(id, ev?.exitCode, ev?.signal);
  });

  dmtermPerfLog(
    "pty:start",
    dmtermPerfNow() - tPty,
    `${session?.kind || "shell"}${session?.useTmux ? "+tmux" : ""} file=${path.basename(String(file || ""))}`
  );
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
  try {
    p.resize(cols, rows);
  } catch (e) {
    // Race: node-pty may mark the session dead before onExit runs; FitAddon/window.resize still calls us.
    const msg = String(e?.message || e || "");
    if (/already exited/i.test(msg)) {
      teardownPty(id);
      return;
    }
    throw e;
  }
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

/** Аутентификация на целевом хосте (как в SSH после jump). */
async function buildSftpTargetAuth(session) {
  const auth = {
    username: String(session.user || "").trim() || undefined,
    password: undefined,
    privateKey: undefined,
    passphrase: undefined,
    agent: undefined
  };
  const sec = session.id ? getSessionSecrets(session.id) : null;
  const targetUH = normalizeUserHost(session?.user, session?.host);
  const password = session.password || sec?.password || (targetUH ? getCredPassword(targetUH) : "") || "";
  const keyPassphrase = session.keyPassphrase || sec?.keyPassphrase || "";
  const identityFile = String(session.identityFile || "").trim();
  if (session.authType !== "agent" && identityFile) {
    try {
      const privateKey = await fs.readFile(identityFile, "utf8");
      if (privateKey) {
        auth.privateKey = privateKey;
        if (keyPassphrase || password) auth.passphrase = keyPassphrase || password;
      }
    } catch {
      if (password) auth.password = password;
    }
  } else if (password) {
    auth.password = password;
  }
  const sock = findSshAuthSock();
  if (sock) {
    auth.agent = sock;
  }
  if (!auth.username) delete auth.username;
  if (!auth.password) delete auth.password;
  if (!auth.privateKey) delete auth.privateKey;
  if (!auth.passphrase) delete auth.passphrase;
  if (!auth.agent) delete auth.agent;
  return auth;
}

/**
 * Прямое подключение или TCP через цепочку jump (аналог ssh -J h1,h2 / ProxyJump).
 * @returns {Promise<{ connectCfg: Record<string, unknown>, jumpClient: { end: () => void } | null }>}
 */
async function collectJumpHops(session) {
  /** @type {Array<{ host: string, port: number, user: string, password?: string, identityFile?: string }>} */
  const rawHops = [];

  if (Array.isArray(session?.jumpProxies) && session.jumpProxies.length > 0) {
    let cfgSessions = null;
    for (const j of session.jumpProxies) {
      if (j.linkedSessionId) {
        if (!cfgSessions) {
          try {
            const cfg = await readConfigFile();
            cfgSessions = cfg?.sessions || [];
          } catch (_) {
            cfgSessions = [];
          }
        }
        const linked = cfgSessions.find((x) => x.id === j.linkedSessionId);
        if (linked) {
          const lUh = normalizeUserHost(linked.user, linked.host);
          const lSec = getSessionSecrets(linked.id);
          const lPass = linked.password || lSec?.password || (lUh ? getCredPassword(lUh) : "") || "";
          rawHops.push({
            host: String(linked.host || "").trim(),
            port: Number(linked.port) || 22,
            user: String(linked.user || "").trim(),
            password: lPass,
            identityFile: linked.identityFile || j.identityFile || ""
          });
          continue;
        }
      }
      if (j.host) {
        const jUh = normalizeUserHost(j.user, j.host);
        const jPass = j.password || (jUh ? getCredPassword(jUh) : "") || String(session.jumpPassword || "").trim();
        rawHops.push({
          host: String(j.host || "").trim(),
          port: Number(j.port) || 22,
          user: String(j.user || "").trim(),
          password: jPass,
          identityFile: j.identityFile || ""
        });
      }
    }
  }

  // Fallback to legacy string jumpProxy (e.g. "user@host:port" or "h1,h2")
  if (rawHops.length === 0 && session?.jumpProxy) {
    const parts = String(session.jumpProxy).split(",").map((p) => p.trim()).filter(Boolean);
    for (const p of parts) {
      const jp = parseUserHostPort(p);
      const jumpUserHostRaw = String(jp.userHost || "").trim();
      let jumpUsername = "";
      if (jumpUserHostRaw.includes("@")) {
        jumpUsername = String(jumpUserHostRaw.split("@")[0] || "").trim();
      }
      if (!jumpUsername) jumpUsername = String(session.user || "").trim();
      const jumpHost = String(jp.host || "").trim();
      const jumpPort = jp.port || 22;
      const jUh = normalizeUserHost(jumpUsername, jumpHost);
      const jPass = String(session.jumpPassword || "").trim() || (jUh ? getCredPassword(jUh) : "") || "";
      if (jumpHost) {
        rawHops.push({
          host: jumpHost,
          port: jumpPort,
          user: jumpUsername,
          password: jPass,
          identityFile: session.jumpIdentityFile || ""
        });
      }
    }
  }

  return rawHops;
}

async function connectJumpHops(rawHops, targetHost, targetPort, defaultUser = "", label = "Jump") {
  const openedClients = [];
  const compositeCloser = {
    end: () => {
      for (const cl of openedClients) {
        try { cl.end(); } catch (_) {}
      }
    }
  };

  try {
    let currentStream = null;

    for (let i = 0; i < rawHops.length; i++) {
      const hop = rawHops[i];
      const jumpCfg = {
        host: hop.host,
        port: hop.port,
        username: hop.user || String(defaultUser || "").trim(),
        readyTimeout: 45000,
        hostVerifier: (keyBuf) => verifySshHostKey(hop.host, hop.port, keyBuf).ok
      };

      if (hop.identityFile) {
        try {
          const pk = await fs.readFile(hop.identityFile, "utf8");
          if (pk) {
            jumpCfg.privateKey = pk;
            if (hop.password) jumpCfg.passphrase = hop.password;
          }
        } catch (_) {}
      }
      if (hop.password && !jumpCfg.privateKey) {
        jumpCfg.password = hop.password;
      }
      const sockAgent = findSshAuthSock();
      if (sockAgent) {
        jumpCfg.agent = sockAgent;
      }

      if (currentStream) {
        jumpCfg.sock = currentStream;
      }

      const client = new SshClient();
      openedClients.push(client);

      await new Promise((resolve, reject) => {
        const onError = (err) => {
          compositeCloser.end();
          reject(new Error(`${label} jump [${hop.host}:${hop.port}]: ${err.message}`));
        };
        client.once("error", onError);
        client.connect(jumpCfg);
        client.once("ready", () => {
          client.removeListener("error", onError);
          resolve();
        });
      });

      const nextHost = i < rawHops.length - 1 ? rawHops[i + 1].host : targetHost;
      const nextPort = i < rawHops.length - 1 ? rawHops[i + 1].port : targetPort;
      currentStream = await new Promise((resolve, reject) => {
        client.forwardOut("127.0.0.1", 0, nextHost, nextPort, (err, stream) => {
          if (err) {
            compositeCloser.end();
            reject(new Error(`${label} forward to [${nextHost}:${nextPort}]: ${err.message}`));
          } else {
            resolve(stream);
          }
        });
      });
    }

    return { stream: currentStream, jumpClient: compositeCloser };
  } catch (err) {
    compositeCloser.end();
    throw err;
  }
}

async function buildSftpConnectBundle(session) {
  const targetAuth = await buildSftpTargetAuth(session);
  const targetHost = String(session.host || "").trim();
  const targetPort = Math.max(1, Number(session.port) || 22);
  if (!targetHost) throw new Error("SFTP: нет целевого host.");

  const rawHops = await collectJumpHops(session);
  if (rawHops.length === 0) {
    return {
      connectCfg: {
        host: targetHost,
        port: targetPort,
        hostVerifier: (keyBuf) => verifySshHostKey(targetHost, targetPort, keyBuf).ok,
        ...targetAuth
      },
      jumpClient: null
    };
  }

  const { stream, jumpClient } = await connectJumpHops(rawHops, targetHost, targetPort, session.user, "SFTP");
  return {
    connectCfg: {
      sock: stream,
      hostVerifier: (keyBuf) => verifySshHostKey(targetHost, targetPort, keyBuf).ok,
      ...targetAuth
    },
    jumpClient
  };
}

ipcMain.handle("sftp:list", async (_evt, { session, remotePath }) => {
  const sftp = new SftpClient();
  /** @type {import("ssh2").Client | null} */
  let jumpClient = null;
  try {
    const bundle = await buildSftpConnectBundle(session);
    jumpClient = bundle.jumpClient;
    await sftp.connect(bundle.connectCfg);
    const targetPath = remotePath || ".";
    let realPath = targetPath;
    try {
      realPath = await sftp.realPath(targetPath);
    } catch {
      realPath = targetPath;
    }
    const list = await sftp.list(realPath);
    return {
      ok: true,
      currentPath: realPath,
      items: list.map((x) => {
        let rightsStr = "";
        if (x.longname && typeof x.longname === "string") {
          const firstWord = x.longname.trim().split(/\s+/)[0];
          if (firstWord && (firstWord.startsWith("d") || firstWord.startsWith("-") || firstWord.startsWith("l"))) {
            rightsStr = firstWord;
          }
        }
        if (!rightsStr && (typeof x.permissions === "number" || typeof x.mode === "number")) {
          const m = x.permissions || x.mode;
          const isDir = x.type === "d";
          const prefix = isDir ? "d" : (x.type === "l" ? "l" : "-");
          const u = (m & 0o400 ? "r" : "-") + (m & 0o200 ? "w" : "-") + (m & 0o100 ? "x" : "-");
          const g = (m & 0o040 ? "r" : "-") + (m & 0o020 ? "w" : "-") + (m & 0o010 ? "x" : "-");
          const o = (m & 0o004 ? "r" : "-") + (m & 0o002 ? "w" : "-") + (m & 0o001 ? "x" : "-");
          rightsStr = prefix + u + g + o;
        }
        if (!rightsStr && x.rights) {
          if (typeof x.rights === "object") {
            const u = x.rights.user || "---";
            const g = x.rights.group || "---";
            const o = x.rights.other || "---";
            rightsStr = (x.type === "d" ? "d" : "-") + u + g + o;
          } else if (typeof x.rights === "string") {
            rightsStr = x.rights;
          }
        }
        if (!rightsStr) {
          rightsStr = x.type === "d" ? "drwxr-xr-x" : "-rw-r--r--";
        }
        return {
          name: x.name,
          type: x.type, // '-' or 'd' or 'l'
          size: x.size,
          modifyTime: x.modifyTime,
          rightsStr
        };
      })
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    try {
      await sftp.end();
    } catch {}
    if (jumpClient) {
      try {
        jumpClient.end();
      } catch {}
    }
  }
});

ipcMain.handle("sftp:download", async (_evt, { session, remotePath, filename }) => {
  const sftp = new SftpClient();
  /** @type {import("ssh2").Client | null} */
  let jumpClient = null;
  try {
    const result = await dialog.showSaveDialog({
      defaultPath: filename || "download.bin"
    });
    if (result.canceled || !result.filePath) return { ok: false, error: "cancelled" };

    const bundle = await buildSftpConnectBundle(session);
    jumpClient = bundle.jumpClient;
    await sftp.connect(bundle.connectCfg);
    await sftp.fastGet(remotePath, result.filePath);
    return { ok: true, path: result.filePath };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    try {
      await sftp.end();
    } catch {}
    if (jumpClient) {
      try {
        jumpClient.end();
      } catch {}
    }
  }
});

ipcMain.handle("sftp:upload", async (_evt, { session, remoteDir }) => {
  const sftp = new SftpClient();
  /** @type {import("ssh2").Client | null} */
  let jumpClient = null;
  try {
    const result = await dialog.showOpenDialog({
      properties: ["openFile"]
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, error: "cancelled" };
    const localPath = result.filePaths[0];
    const base = path.basename(localPath);
    const target = `${remoteDir || "."}/${base}`;

    const bundle = await buildSftpConnectBundle(session);
    jumpClient = bundle.jumpClient;
    await sftp.connect(bundle.connectCfg);
    await sftp.fastPut(localPath, target);
    return { ok: true, remotePath: target };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    try {
      await sftp.end();
    } catch {}
    if (jumpClient) {
      try {
        jumpClient.end();
      } catch {}
    }
  }
});

const handleLocalList = async (_evt, req) => {
  try {
    const rawPath = req?.localPath;
    const targetDir = rawPath ? path.resolve(rawPath) : os.homedir();
    const entries = await fs.readdir(targetDir, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
      try {
        const fullPath = path.join(targetDir, entry.name);
        let stat = null;
        try {
          stat = await fs.stat(fullPath);
        } catch {
          // Skip inaccessible entries
        }
        let rightsStr = "";
        if (stat) {
          const m = stat.mode;
          const isDir = entry.isDirectory();
          const prefix = isDir ? 'd' : '-';
          const u = (m & 0o400 ? 'r' : '-') + (m & 0o200 ? 'w' : '-') + (m & 0o100 ? 'x' : '-');
          const g = (m & 0o040 ? 'r' : '-') + (m & 0o020 ? 'w' : '-') + (m & 0o010 ? 'x' : '-');
          const o = (m & 0o004 ? 'r' : '-') + (m & 0o002 ? 'w' : '-') + (m & 0o001 ? 'x' : '-');
          rightsStr = prefix + u + g + o;
        }
        items.push({
          name: entry.name,
          type: entry.isDirectory() ? "d" : "f",
          size: stat ? stat.size : 0,
          modifyTime: stat ? stat.mtimeMs : 0,
          rightsStr
        });
      } catch {}
    }
    items.sort((a, b) => {
      if (a.type === "d" && b.type !== "d") return -1;
      if (a.type !== "d" && b.type === "d") return 1;
      return a.name.localeCompare(b.name);
    });
    return { ok: true, currentPath: targetDir, items };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
};
ipcMain.handle("local:list", handleLocalList);
ipcMain.handle("sftp:localList", handleLocalList);

/** @type {Map<string, { sftp: import("ssh2-sftp-client"), jumpClient: any, dest: string, aborted: boolean }>} */
const activeSftpDownloads = new Map();

ipcMain.handle("sftp:cancelDownload", async (_evt, { downloadId }) => {
  const rec = activeSftpDownloads.get(downloadId);
  if (!rec) return { ok: false, error: "not_found" };
  rec.aborted = true;
  try {
    await rec.sftp.end();
  } catch {}
  if (rec.jumpClient) {
    try { rec.jumpClient.end(); } catch {}
  }
  try {
    if (fsSync.existsSync(rec.dest)) {
      await fs.unlink(rec.dest);
    }
  } catch {}
  activeSftpDownloads.delete(downloadId);
  return { ok: true };
});

/** @type {Map<string, { sftp: import("ssh2-sftp-client"), jumpClient: any, target: string, aborted: boolean }>} */
const activeSftpUploads = new Map();

ipcMain.handle("sftp:cancelUpload", async (_evt, { uploadId }) => {
  const rec = activeSftpUploads.get(uploadId);
  if (!rec) return { ok: false, error: "not_found" };
  rec.aborted = true;
  try {
    await rec.sftp.end();
  } catch {}
  if (rec.jumpClient) {
    try { rec.jumpClient.end(); } catch {}
  }
  activeSftpUploads.delete(uploadId);
  return { ok: true };
});

async function collectLocalFilesRecursive(rootDir, relPrefix = "") {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  const files = [];
  const dirs = [];
  for (const ent of entries) {
    const abs = path.join(rootDir, ent.name);
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      dirs.push(rel);
      const sub = await collectLocalFilesRecursive(abs, rel);
      dirs.push(...sub.dirs);
      files.push(...sub.files);
    } else if (ent.isFile()) {
      files.push({ abs, rel });
    }
  }
  return { files, dirs };
}

async function collectRemoteFilesRecursive(sftp, rootRemoteDir, relPrefix = "") {
  const entries = await sftp.list(rootRemoteDir);
  const files = [];
  const dirs = [];
  for (const ent of entries) {
    if (!ent.name || ent.name === "." || ent.name === "..") continue;
    const remoteChild = rootRemoteDir.endsWith("/") ? `${rootRemoteDir}${ent.name}` : `${rootRemoteDir}/${ent.name}`;
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.type === "d") {
      dirs.push(rel);
      const sub = await collectRemoteFilesRecursive(sftp, remoteChild, rel);
      dirs.push(...sub.dirs);
      files.push(...sub.files);
    } else {
      files.push({ remote: remoteChild, rel });
    }
  }
  return { files, dirs };
}

ipcMain.handle("sftp:downloadDirect", async (_evt, { session, remotePath, localDestDir, filename, downloadId }) => {
  const sftp = new SftpClient();
  /** @type {import("ssh2").Client | null} */
  let jumpClient = null;
  const id = String(downloadId || crypto.randomUUID());
  const dest = path.join(localDestDir, filename);
  const rec = { sftp, jumpClient: null, dest, aborted: false };
  activeSftpDownloads.set(id, rec);

  try {
    const bundle = await buildSftpConnectBundle(session);
    jumpClient = bundle.jumpClient;
    rec.jumpClient = jumpClient;
    await sftp.connect(bundle.connectCfg);

    const makeStep = (label) => {
      let lastTime = Date.now();
      let lastBytes = 0;
      let speedBytesPerSec = 0;
      return (transferred, _chunk, total) => {
        if (rec.aborted) {
          throw new Error("download_cancelled");
        }
        const now = Date.now();
        const timeDiff = (now - lastTime) / 1000;
        if (timeDiff >= 0.25 || transferred === total) {
          if (timeDiff > 0) {
            speedBytesPerSec = (transferred - lastBytes) / timeDiff;
          }
          lastTime = now;
          lastBytes = transferred;
          const remainingBytes = Math.max(0, total - transferred);
          const etaSec = speedBytesPerSec > 0 ? Math.round(remainingBytes / speedBytesPerSec) : 0;
          const percent = total > 0 ? Math.round((transferred / total) * 100) : 0;
          for (const w of BrowserWindow.getAllWindows()) {
            w.webContents.send("sftp:downloadProgress", {
              downloadId: id,
              filename: label,
              transferred,
              total,
              percent,
              speedBytesPerSec: Math.round(speedBytesPerSec),
              etaSec
            });
          }
        }
      };
    };

    const remoteStat = await sftp.stat(remotePath);
    if (remoteStat?.isDirectory) {
      await fs.mkdir(dest, { recursive: true });
      const { files, dirs } = await collectRemoteFilesRecursive(sftp, remotePath);
      for (const d of dirs) {
        if (rec.aborted) throw new Error("download_cancelled");
        await fs.mkdir(path.join(dest, ...d.split("/")), { recursive: true });
      }
      for (const f of files) {
        if (rec.aborted) throw new Error("download_cancelled");
        const localFile = path.join(dest, ...f.rel.split("/"));
        await fs.mkdir(path.dirname(localFile), { recursive: true });
        await sftp.fastGet(f.remote, localFile, { step: makeStep(`${filename}/${f.rel}`) });
      }
    } else {
      await sftp.fastGet(remotePath, dest, { step: makeStep(filename) });
    }

    return { ok: true, path: dest, downloadId: id };
  } catch (e) {
    if (rec.aborted || String(e?.message || e).includes("download_cancelled")) {
      try {
        if (fsSync.existsSync(dest)) await fs.unlink(dest);
      } catch {}
      return { ok: false, error: "cancelled", cancelled: true, downloadId: id };
    }
    return { ok: false, error: String(e?.message || e), downloadId: id };
  } finally {
    activeSftpDownloads.delete(id);
    try {
      await sftp.end();
    } catch {}
    if (jumpClient) {
      try {
        jumpClient.end();
      } catch {}
    }
  }
});

ipcMain.handle("sftp:uploadDirect", async (_evt, { session, localFilePath, remoteDir, uploadId }) => {
  const sftp = new SftpClient();
  /** @type {import("ssh2").Client | null} */
  let jumpClient = null;
  const id = String(uploadId || crypto.randomUUID());
  const base = path.basename(localFilePath);
  const target = remoteDir.endsWith("/") ? `${remoteDir}${base}` : `${remoteDir}/${base}`;
  const rec = { sftp, jumpClient: null, target, aborted: false };
  activeSftpUploads.set(id, rec);

  try {
    const bundle = await buildSftpConnectBundle(session);
    jumpClient = bundle.jumpClient;
    rec.jumpClient = jumpClient;
    await sftp.connect(bundle.connectCfg);

    const makeStep = (label) => {
      let lastTime = Date.now();
      let lastBytes = 0;
      let speedBytesPerSec = 0;
      return (transferred, _chunk, total) => {
        if (rec.aborted) {
          throw new Error("upload_cancelled");
        }
        const now = Date.now();
        const timeDiff = (now - lastTime) / 1000;
        if (timeDiff >= 0.25 || transferred === total) {
          if (timeDiff > 0) {
            speedBytesPerSec = (transferred - lastBytes) / timeDiff;
          }
          lastTime = now;
          lastBytes = transferred;
          const remainingBytes = Math.max(0, total - transferred);
          const etaSec = speedBytesPerSec > 0 ? Math.round(remainingBytes / speedBytesPerSec) : 0;
          const percent = total > 0 ? Math.round((transferred / total) * 100) : 0;
          for (const w of BrowserWindow.getAllWindows()) {
            w.webContents.send("sftp:uploadProgress", {
              uploadId: id,
              filename: label,
              transferred,
              total,
              percent,
              speedBytesPerSec: Math.round(speedBytesPerSec),
              etaSec
            });
          }
        }
      };
    };

    const localStat = await fs.stat(localFilePath);
    if (localStat.isDirectory()) {
      await sftp.mkdir(target, true);
      const { files, dirs } = await collectLocalFilesRecursive(localFilePath);
      for (const d of dirs) {
        if (rec.aborted) throw new Error("upload_cancelled");
        await sftp.mkdir(`${target}/${d}`, true);
      }
      for (const f of files) {
        if (rec.aborted) throw new Error("upload_cancelled");
        const remoteFile = `${target}/${f.rel}`;
        const remoteParent = remoteFile.slice(0, remoteFile.lastIndexOf("/"));
        if (remoteParent) {
          await sftp.mkdir(remoteParent, true).catch(() => {});
        }
        await sftp.fastPut(f.abs, remoteFile, { step: makeStep(`${base}/${f.rel}`) });
      }
    } else {
      await sftp.fastPut(localFilePath, target, { step: makeStep(base) });
    }

    return { ok: true, remotePath: target, uploadId: id };
  } catch (e) {
    if (rec.aborted || String(e?.message || e).includes("upload_cancelled")) {
      try {
        const cleanupSftp = new SftpClient();
        const bundle = await buildSftpConnectBundle(session);
        await cleanupSftp.connect(bundle.connectCfg);
        await cleanupSftp.delete(target).catch(() => {});
        await cleanupSftp.end().catch(() => {});
        if (bundle.jumpClient) bundle.jumpClient.end();
      } catch {}
      return { ok: false, error: "cancelled", cancelled: true, uploadId: id };
    }
    return { ok: false, error: String(e?.message || e), uploadId: id };
  } finally {
    activeSftpUploads.delete(id);
    try {
      await sftp.end();
    } catch {}
    if (jumpClient) {
      try {
        jumpClient.end();
      } catch {}
    }
  }
});

ipcMain.handle("sftp:mkdir", async (_evt, { session, remoteDir, name }) => {
  const sftp = new SftpClient();
  let jumpClient = null;
  try {
    const bundle = await buildSftpConnectBundle(session);
    jumpClient = bundle.jumpClient;
    await sftp.connect(bundle.connectCfg);
    const cleanDir = (remoteDir || ".").replace(/\/+$/, "");
    const target = `${cleanDir}/${name.trim()}`;
    await sftp.mkdir(target, true);
    return { ok: true, remotePath: target };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    try { await sftp.end(); } catch {}
    if (jumpClient) { try { jumpClient.end(); } catch {} }
  }
});

ipcMain.handle("sftp:delete", async (_evt, { session, remotePath, isDir }) => {
  const sftp = new SftpClient();
  let jumpClient = null;
  try {
    const bundle = await buildSftpConnectBundle(session);
    jumpClient = bundle.jumpClient;
    await sftp.connect(bundle.connectCfg);
    if (isDir) {
      await sftp.rmdir(remotePath, true);
    } else {
      await sftp.delete(remotePath);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    try { await sftp.end(); } catch {}
    if (jumpClient) { try { jumpClient.end(); } catch {} }
  }
});

const handleLocalMkdir = async (_evt, { localDir, name }) => {
  try {
    const target = path.join(localDir || os.homedir(), name.trim());
    await fs.mkdir(target, { recursive: true });
    return { ok: true, path: target };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
};
ipcMain.handle("local:mkdir", handleLocalMkdir);
ipcMain.handle("sftp:localMkdir", handleLocalMkdir);

const handleLocalDelete = async (_evt, { localPath }) => {
  try {
    await fs.rm(localPath, { recursive: true, force: true });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
};
ipcMain.handle("local:delete", handleLocalDelete);
ipcMain.handle("sftp:localDelete", handleLocalDelete);

ipcMain.handle("logs:list", async (_evt, req) => {
  try {
    const logsDir = getSessionLogsDir();
    const files = await fs.readdir(logsDir);
    const targetSessionId = req?.sessionId;
    const result = [];
    const key = getLogEncryptionKey();

    for (const file of files) {
      if (!file.endsWith(".dmterm_log")) continue;
      try {
        const filePath = path.join(logsDir, file);
        const stat = await fs.stat(filePath);
        const raw = await fs.readFile(filePath, "utf8");
        const encrypted = JSON.parse(raw);
        const decrypted = aesGcmDecrypt(key, encrypted);
        const log = JSON.parse(decrypted);

        if (targetSessionId && log.sessionId !== targetSessionId) {
          continue;
        }

        result.push({
          id: log.id,
          sessionId: log.sessionId,
          sessionName: log.sessionName,
          host: log.host,
          user: log.user,
          startTime: log.startTime,
          endTime: log.endTime,
          durationSec: log.durationSec,
          linesCount: log.linesCount,
          sizeBytes: stat.size
        });
      } catch {
        // Skip unreadable or corrupt file
      }
    }

    result.sort((a, b) => b.startTime - a.startTime);
    return { ok: true, logs: result };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("logs:read", async (_evt, { logId }) => {
  try {
    if (!logId) return { ok: false, error: "Missing logId" };
    const logsDir = path.resolve(getSessionLogsDir());
    const cleanId = path.basename(String(logId || ""));
    if (!cleanId || cleanId !== String(logId) || cleanId.includes("..")) {
      return { ok: false, error: "Invalid logId" };
    }
    const filePath = path.resolve(logsDir, `${cleanId}.dmterm_log`);
    if (!filePath.startsWith(logsDir + path.sep)) {
      return { ok: false, error: "Invalid logId" };
    }
    const key = getLogEncryptionKey();
    const raw = await fs.readFile(filePath, "utf8");
    const encrypted = JSON.parse(raw);
    const decrypted = aesGcmDecrypt(key, encrypted);
    const log = JSON.parse(decrypted);
    return { ok: true, log };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("logs:delete", async (_evt, { logId, logIds }) => {
  try {
    const logsDir = getSessionLogsDir();
    const ids = Array.isArray(logIds) ? logIds : logId ? [logId] : [];
    if (ids.length === 0) return { ok: false, error: "Missing logId" };
    for (const id of ids) {
      const cleanId = path.basename(String(id || ""));
      const filePath = path.join(logsDir, `${cleanId}.dmterm_log`);
      try {
        await fs.unlink(filePath);
      } catch {}
    }
    return { ok: true, count: ids.length };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});

ipcMain.handle("logs:clear", async (_evt, req) => {
  try {
    const logsDir = getSessionLogsDir();
    const files = await fs.readdir(logsDir);
    const targetSessionId = req?.sessionId;
    const key = getLogEncryptionKey();

    for (const file of files) {
      if (!file.endsWith(".dmterm_log")) continue;
      const filePath = path.join(logsDir, file);
      if (!targetSessionId) {
        await fs.unlink(filePath);
      } else {
        try {
          const raw = await fs.readFile(filePath, "utf8");
          const encrypted = JSON.parse(raw);
          const decrypted = aesGcmDecrypt(key, encrypted);
          const log = JSON.parse(decrypted);
          if (log.sessionId === targetSessionId) {
            await fs.unlink(filePath);
          }
        } catch {}
      }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
});





const { startVncProxy, stopVncProxy } = require("./vncProxy.cjs");

ipcMain.handle("vnc:startProxy", async (_evt, req) => {
  try {
    return await startVncProxy(req);
  } catch (err) {
    return { error: String(err?.message || err) };
  }
});

ipcMain.handle("vnc:stopProxy", async (_evt, req) => {
  try {
    return stopVncProxy(req);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});


const {
  handleOpenSpiceFile,
  handleOpenSpiceContent,
  handleScanRecentSpiceFiles,
  handleLaunchViewer
} = require("./spiceHandler.cjs");
const { startSpiceProxy, stopSpiceProxy } = require("./spiceProxy.cjs");

ipcMain.handle("spice:openFile", handleOpenSpiceFile);
ipcMain.handle("spice:openContent", handleOpenSpiceContent);
ipcMain.handle("spice:scanRecent", handleScanRecentSpiceFiles);
ipcMain.handle("spice:launchViewer", handleLaunchViewer);
ipcMain.handle("spice:startProxy", async (evt, req) => {
  try {
    const win = (evt && evt.sender ? BrowserWindow.fromWebContents(evt.sender) : null) || BrowserWindow.getAllWindows()[0] || null;
    return await startSpiceProxy(req, win);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});
ipcMain.handle("spice:stopProxy", async (_evt, req) => {
  try {
    return stopSpiceProxy(req);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

const {
  handleOpenRdpFile,
  handleOpenRdpContent,
  handleLaunchRdpViewer
} = require("./rdpHandler.cjs");
const { startRdpProxy, stopRdpProxy } = require("./rdpProxy.cjs");

ipcMain.handle("rdp:openFile", handleOpenRdpFile);
ipcMain.handle("rdp:openContent", handleOpenRdpContent);
ipcMain.handle("rdp:launchViewer", handleLaunchRdpViewer);
ipcMain.handle("rdp:startProxy", async (evt, req) => {
  try {
    const onNegotiated = ({ proxyId, usedCredSsp }) => {
      try {
        evt?.sender?.send("rdp:negotiated", { proxyId, usedCredSsp });
      } catch (_) {}
    };
    const onError = (payload) => {
      try {
        evt?.sender?.send("rdp:proxyError", payload);
      } catch (_) {}
    };
    const rdpSession = req?.session;
    const rawHops = rdpSession ? await collectJumpHops(rdpSession) : [];
    if (rawHops.length === 0) {
      return await startRdpProxy({ onNegotiated, onError });
    }
    const jumpClosers = new Set();
    return await startRdpProxy({
      onNegotiated,
      onError,
      connectTcp: async (host, port) => {
        const { stream, jumpClient } = await connectJumpHops(
          rawHops,
          host,
          port,
          rdpSession?.user || "",
          "RDP"
        );
        if (jumpClient) jumpClosers.add(jumpClient);
        return stream;
      },
      onConnectionClose: () => {
        for (const jc of jumpClosers) {
          try { jc.end(); } catch (_) {}
        }
        jumpClosers.clear();
      },
      onClose: () => {
        for (const jc of jumpClosers) {
          try { jc.end(); } catch (_) {}
        }
        jumpClosers.clear();
      }
    });
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});
ipcMain.handle("rdp:selectDirectory", async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
    const result = await dialog.showOpenDialog(win || undefined, {
      title: "Выберите общую папку для RDP (Drive Redirection)",
      properties: ["openDirectory", "createDirectory"]
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
    return { ok: true, path: result.filePaths[0] };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});
ipcMain.handle("rdp:stopProxy", async (_evt, req) => {
  try {
    return stopRdpProxy(req?.proxyId);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});
ipcMain.handle("rdp:trustCert", async (_evt, req) => {
  try {
    const key = typeof req?.key === "string" ? req.key.trim() : "";
    const fingerprint = typeof req?.fingerprint === "string" ? req.fingerprint.trim() : "";
    if (!key.startsWith("rdp:") || !/^[a-f0-9]{64}$/i.test(fingerprint)) {
      return { ok: false, error: "Invalid certificate trust key or SHA-256 fingerprint" };
    }
    return trustTofuCert(key, fingerprint);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});
ipcMain.handle("clipboard:readText", () => {
  try {
    return { ok: true, text: clipboard.readText() };
  } catch (err) {
    return { ok: false, text: "", error: String(err?.message || err) };
  }
});
ipcMain.handle("clipboard:writeText", (_evt, text) => {
  try {
    clipboard.writeText(String(text ?? ""));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});
