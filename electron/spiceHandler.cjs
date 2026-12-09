const { dialog, app, BrowserWindow } = require("electron");
const fs = require("fs").promises;
const fsSync = require("fs");
const path = require("path");
const os = require("os");
const { spawn, execFileSync } = require("child_process");

function parseVirtViewerConfig(raw) {
  if (!raw || typeof raw !== "string") {
    return {
      type: "spice",
      host: "",
      title: "SPICE Session",
      raw: ""
    };
  }

  const lines = raw.split(/\r?\n/);
  const config = {};
  let currentKey = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      currentKey = null;
      continue;
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx !== -1) {
      const key = line.slice(0, eqIdx).trim().toLowerCase();
      const val = line.slice(eqIdx + 1).trim();
      config[key] = val;
      currentKey = key;
    } else if (currentKey === "ca") {
      // Multiline CA certificate support
      config["ca"] = (config["ca"] ? config["ca"] + "\n" : "") + trimmed;
    }
  }

  let pveVmId = undefined;
  let pveNode = undefined;
  let pvePort = undefined;

  const rawHost = config["host"] || "";
  // Proxmox pvespiceproxy host format: pvespiceproxy:<ticket>:<vmid>:<node>:<port>::<checksum>
  if (rawHost.startsWith("pvespiceproxy:")) {
    const parts = rawHost.split(":");
    if (parts.length >= 5) {
      pveVmId = parts[2] || undefined;
      pveNode = parts[3] || undefined;
      const parsedPort = Number(parts[4]);
      if (!Number.isNaN(parsedPort) && parsedPort > 0) {
        pvePort = parsedPort;
      }
    }
  }

  const explicitPort = config["port"] ? Number(config["port"]) : undefined;
  const explicitTlsPort = config["tls-port"] ? Number(config["tls-port"]) : undefined;

  const port = explicitPort || pvePort;
  const tlsPort = explicitTlsPort;

  return {
    type: config["type"] || "spice",
    host: rawHost,
    port,
    tlsPort,
    password: config["password"] || "",
    title: config["title"] || (pveVmId ? `CT/VM ${pveVmId} (${pveNode || "Proxmox"})` : "SPICE Session"),
    proxy: config["proxy"] || "",
    ca: config["ca"] || "",
    fullscreen: config["fullscreen"] === "1",
    deleteThisFile: config["delete-this-file"] === "1",
    hostSubject: config["host-subject"] || "",
    toggleFullscreen: config["toggle-fullscreen"] || "",
    releaseCursor: config["release-cursor"] || "",
    secureAttention: config["secure-attention"] || "",
    pveVmId,
    pveNode,
    pvePort,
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
        const out = execFileSync(isWin ? "where" : "which", [cmd], {
          stdio: ["ignore", "pipe", "ignore"],
          windowsHide: true
        })
          .toString()
          .trim()
          .split(/\r?\n/)[0];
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

async function findRecentSpiceFiles() {
  const dirs = new Set();
  try {
    const dl = app.getPath("downloads");
    if (dl && fsSync.existsSync(dl)) dirs.add(dl);
  } catch {}

  const home = os.homedir();
  if (home) {
    const zDir = path.join(home, "Загрузки");
    if (fsSync.existsSync(zDir)) dirs.add(zDir);
    const dDir = path.join(home, "Downloads");
    if (fsSync.existsSync(dDir)) dirs.add(dDir);
  }

  const found = [];
  const maxAgeMs = 48 * 60 * 60 * 1000; // 48 hours
  const now = Date.now();

  for (const dir of dirs) {
    try {
      const files = await fs.readdir(dir);
      for (const file of files) {
        const fullPath = path.join(dir, file);
        try {
          const stat = await fs.stat(fullPath);
          if (!stat.isFile()) continue;
          if (now - stat.mtimeMs > maxAgeMs) continue;

          const lower = file.toLowerCase();
          const isSpiceExt = lower.endsWith(".vv") || lower.endsWith(".spice");
          const isSpiceName = lower.startsWith("pve-spice") || lower.startsWith("spiceproxy");

          let isSpice = isSpiceExt || isSpiceName;
          let sample = "";

          if (!isSpice && stat.size < 100 * 1024) {
            try {
              const handle = await fs.open(fullPath, "r");
              const buf = Buffer.alloc(Math.min(stat.size, 512));
              await handle.read(buf, 0, buf.length, 0);
              await handle.close();
              sample = buf.toString("utf8");
              if (sample.includes("[virt-viewer]") || sample.includes("type=spice") || sample.includes("pvespiceproxy")) {
                isSpice = true;
              }
            } catch {}
          }

          if (isSpice) {
            let title = file;
            if (!sample && stat.size < 20 * 1024) {
              try {
                sample = await fs.readFile(fullPath, "utf8");
              } catch {}
            }
            if (sample) {
              const parsed = parseVirtViewerConfig(sample);
              if (parsed.title) title = parsed.title;
            }

            found.push({
              fileName: file,
              filePath: fullPath,
              title,
              size: stat.size,
              mtime: stat.mtimeMs
            });
          }
        } catch {}
      }
    } catch {}
  }

  found.sort((a, b) => b.mtime - a.mtime);
  return found;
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

      // Important: Put 'Все файлы (*)' first so on Linux GTK all files in Downloads are shown,
      // including files without .vv extension (e.g. pve-spice, download, spiceproxy)
      const result = await dialog.showOpenDialog(win || undefined, {
        title: "Открыть SPICE файл конфигурации (Proxmox / Virt-Viewer)",
        defaultPath: defaultPath || undefined,
        filters: [
          { name: "Все файлы (*)", extensions: ["*"] },
          { name: "Файлы SPICE (*.vv, *.spice, *.txt, *.ini)", extensions: ["vv", "spice", "txt", "ini", "conf"] }
        ],
        properties: ["openFile"]
      });

      if (result.canceled || !result.filePaths?.[0]) {
        return { ok: false, error: "cancelled" };
      }
      filePath = result.filePaths[0];
    }

    const stat = await fs.stat(filePath);
    const fileAgeSec = Math.max(0, Math.round((Date.now() - stat.mtimeMs) / 1000));
    const raw = await fs.readFile(filePath, "utf8");
    const config = parseVirtViewerConfig(raw);
    const isProxmoxTicket = config.host.startsWith("pvespiceproxy:") || Boolean(config.proxy);
    config.fileAgeSec = fileAgeSec;
    config.isExpiredTicket = isProxmoxTicket && fileAgeSec > 35;

    // If the file does not end with .vv, remote-viewer may reject it.
    // Create a temporary .vv file copy to ensure remote-viewer launches reliably.
    let effectiveViewerPath = filePath;
    if (!filePath.toLowerCase().endsWith(".vv")) {
      const tempPath = path.join(os.tmpdir(), `dmterm-${Date.now()}-${path.basename(filePath)}.vv`);
      await fs.writeFile(tempPath, raw, "utf8");
      effectiveViewerPath = tempPath;
    }

    const launchResult = launchRemoteViewer(effectiveViewerPath);

    return {
      ok: true,
      filePath,
      effectiveViewerPath,
      config,
      launchedNative: launchResult.launched,
      nativeCommand: launchResult.command || undefined,
      nativeError: launchResult.error || undefined
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function handleOpenSpiceContent(_evt, req) {
  try {
    const raw = req?.content || "";
    if (!raw.trim()) {
      return { ok: false, error: "Текст конфигурации пуст" };
    }

    const config = parseVirtViewerConfig(raw);
    const safeTitle = (config.title || "spice-session").replace(/[^a-zA-Z0-9_\u0400-\u04FF-]/g, "_");
    const tempPath = path.join(os.tmpdir(), `dmterm-${Date.now()}-${safeTitle}.vv`);
    await fs.writeFile(tempPath, raw, "utf8");

    const launchResult = launchRemoteViewer(tempPath);

    return {
      ok: true,
      filePath: tempPath,
      effectiveViewerPath: tempPath,
      config,
      launchedNative: launchResult.launched,
      nativeCommand: launchResult.command || undefined,
      nativeError: launchResult.error || undefined
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function handleScanRecentSpiceFiles() {
  try {
    const files = await findRecentSpiceFiles();
    return { ok: true, files };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), files: [] };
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
  findRecentSpiceFiles,
  handleOpenSpiceFile,
  handleOpenSpiceContent,
  handleScanRecentSpiceFiles,
  handleLaunchViewer
};
