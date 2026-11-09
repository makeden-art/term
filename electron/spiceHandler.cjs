const { dialog, app, BrowserWindow } = require("electron");
const fs = require("fs").promises;
const fsSync = require("fs");
const path = require("path");
const { spawn, execSync } = require("child_process");

function parseVirtViewerConfig(raw) {
  const lines = raw.split(/\r?\n/);
  const config = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx !== -1) {
      const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
      const val = trimmed.slice(eqIdx + 1).trim();
      config[key] = val;
    }
  }
  return {
    type: config["type"] || "spice",
    host: config["host"] || "",
    port: config["port"] ? Number(config["port"]) : undefined,
    tlsPort: config["tls-port"] ? Number(config["tls-port"]) : undefined,
    password: config["password"] || "",
    title: config["title"] || "SPICE Session",
    proxy: config["proxy"] || "",
    ca: config["ca"] || "",
    fullscreen: config["fullscreen"] === "1",
    deleteThisFile: config["delete-this-file"] === "1",
    raw
  };
}

function findRemoteViewerExecutable() {
  const isWin = process.platform === "win32";
  const candidates = isWin
    ? [
        "remote-viewer.exe",
        "virt-viewer.exe",
        "C:\\Program Files\\VirtViewer\\bin\\remote-viewer.exe",
        "C:\\Program Files (x86)\\VirtViewer\\bin\\remote-viewer.exe"
      ]
    : [
        "remote-viewer",
        "virt-viewer",
        "/usr/bin/remote-viewer",
        "/usr/bin/virt-viewer",
        "/usr/local/bin/remote-viewer"
      ];

  for (const cmd of candidates) {
    try {
      if (path.isAbsolute(cmd)) {
        if (fsSync.existsSync(cmd)) return cmd;
      } else {
        const checkCmd = isWin ? `where "${cmd}"` : `which "${cmd}"`;
        const out = execSync(checkCmd, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim().split(/\r?\n/)[0];
        if (out && fsSync.existsSync(out)) return out;
      }
    } catch {}
  }
  return null;
}

function launchRemoteViewer(filePath) {
  const execPath = findRemoteViewerExecutable();
  if (!execPath) return { launched: false, error: "remote-viewer binary not found" };

  try {
    const child = spawn(execPath, [filePath], {
      detached: true,
      stdio: "ignore"
    });
    child.unref();
    return { launched: true, command: execPath };
  } catch (err) {
    return { launched: false, error: String(err?.message || err) };
  }
}

async function handleOpenSpiceFile(_evt, req) {
  try {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
    let filePath = req?.filePath;

    if (!filePath) {
      let defaultPath = "";
      try {
        defaultPath = app.getPath("downloads");
      } catch {
        defaultPath = "";
      }

      const result = await dialog.showOpenDialog(win || undefined, {
        title: "Открыть SPICE файл (.vv)",
        defaultPath: defaultPath || undefined,
        filters: [
          { name: "Файлы соединения Virt-Viewer / SPICE (*.vv)", extensions: ["vv"] },
          { name: "Все файлы (*.*)", extensions: ["*"] }
        ],
        properties: ["openFile"]
      });

      if (result.canceled || !result.filePaths?.[0]) {
        return { ok: false, error: "cancelled" };
      }
      filePath = result.filePaths[0];
    }

    const raw = await fs.readFile(filePath, "utf8");
    const config = parseVirtViewerConfig(raw);
    const launchResult = launchRemoteViewer(filePath);

    return {
      ok: true,
      filePath,
      config,
      launchedNative: launchResult.launched,
      nativeCommand: launchResult.command || undefined,
      nativeError: launchResult.error || undefined
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function handleLaunchViewer(_evt, req) {
  if (!req?.filePath) return { ok: false, error: "No filePath provided" };
  const res = launchRemoteViewer(req.filePath);
  return { ok: res.launched, ...res };
}

module.exports = {
  parseVirtViewerConfig,
  findRemoteViewerExecutable,
  launchRemoteViewer,
  handleOpenSpiceFile,
  handleLaunchViewer
};
