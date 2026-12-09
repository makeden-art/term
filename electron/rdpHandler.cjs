const { dialog, app, BrowserWindow } = require("electron");
const fs = require("fs").promises;
const fsSync = require("fs");
const path = require("path");
const os = require("os");
const { spawn, execFileSync } = require("child_process");

function parseRdpConfig(raw) {
  if (!raw || typeof raw !== "string") {
    return {
      host: "127.0.0.1",
      port: 3389,
      title: "RDP Session",
      raw: ""
    };
  }

  const lines = raw.split(/\r?\n/);
  const map = {};

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;

    const firstColon = trimmed.indexOf(":");
    if (firstColon !== -1) {
      const secondColon = trimmed.indexOf(":", firstColon + 1);
      if (secondColon !== -1) {
        const key = trimmed.slice(0, firstColon).trim().toLowerCase();
        const val = trimmed.slice(secondColon + 1).trim();
        map[key] = val;
        continue;
      }
    }

    const eqIdx = trimmed.indexOf("=");
    if (eqIdx !== -1) {
      const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
      const val = trimmed.slice(eqIdx + 1).trim();
      map[key] = val;
    }
  }

  const rawAddr = map["full address"] || map["server"] || map["host"] || "";
  let host = rawAddr;
  let port = 3389;

  if (rawAddr.includes(":")) {
    const parts = rawAddr.split(":");
    host = parts[0].trim();
    const p = Number(parts[1]);
    if (!Number.isNaN(p) && p > 0) port = p;
  }

  if (!host) {
    host = "127.0.0.1";
  }

  if (map["server port"]) {
    const p = Number(map["server port"]);
    if (!Number.isNaN(p) && p > 0) port = p;
  } else if (map["port"]) {
    const p = Number(map["port"]);
    if (!Number.isNaN(p) && p > 0) port = p;
  }

  const user = map["username"] || map["user"] || undefined;
  const domain = map["domain"] || undefined;
  const password = map["password"] || undefined;

  let desktopWidth = undefined;
  if (map["desktopwidth"]) {
    const w = Number(map["desktopwidth"]);
    if (!Number.isNaN(w) && w > 0) desktopWidth = w;
  }

  let desktopHeight = undefined;
  if (map["desktopheight"]) {
    const h = Number(map["desktopheight"]);
    if (!Number.isNaN(h) && h > 0) desktopHeight = h;
  }

  const screenMode = Number(map["screen mode id"]);
  const fullscreen = screenMode === 2 || map["fullscreen"] === "1" || map["fullscreen"] === "true";

  const sharedFolder = map["shared folder"] || map["sharedfolder"] || map["drive"] || map["drivestoredirect"] || undefined;

  let title = map["title"] || map["alternate shell"] || "";
  if (!title) {
    title = user ? `${user}@${host}:${port}` : `${host}:${port}`;
  }

  return {
    host,
    port,
    user,
    domain,
    password,
    title,
    desktopWidth,
    desktopHeight,
    fullscreen,
    sharedFolder,
    raw
  };
}

function findRdpExecutable() {
  const isWin = process.platform === "win32";
  const candidates = isWin
    ? [
        "mstsc.exe",
        "C:\\Windows\\System32\\mstsc.exe",
        "C:\\Windows\\SysWOW64\\mstsc.exe"
      ]
    : [
        "xfreerdp3",
        "xfreerdp",
        "wlfreerdp",
        "/usr/bin/xfreerdp3",
        "/usr/bin/xfreerdp",
        "/usr/local/bin/xfreerdp",
        "/usr/bin/wlfreerdp",
        "remmina",
        "/usr/bin/remmina"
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

function launchRdpViewer(filePath, config = {}) {
  const isWin = process.platform === "win32";
  const execPath = findRdpExecutable();

  if (!execPath) {
    return {
      launched: false,
      error: isWin
        ? "Утилита mstsc.exe не найдена в системе"
        : "Клиент FreeRDP (xfreerdp) не найден в системе. Установите: sudo apt install freerdp2-x11"
    };
  }

  const normConfig = { ...config };
  if (!normConfig.host && normConfig.fullAddress) {
    const parts = normConfig.fullAddress.split(":");
    normConfig.host = parts[0];
    if (parts[1] && !normConfig.port) normConfig.port = Number(parts[1]);
  }
  if (!normConfig.user && normConfig.username) {
    normConfig.user = normConfig.username;
  }
  config = normConfig;

  try {
    let args = [];

    if (isWin) {
      if (filePath && fsSync.existsSync(filePath)) {
        args = [filePath];
        if (config.user && config.password) {
          try {
            const userArg = config.domain ? `${config.domain}\\${config.user}` : config.user;
            const targetHost = String(config.host || "").replace(/.*@/, "");
            execFileSync("cmdkey", [`/generic:TERMSRV/${targetHost}`, `/user:${userArg}`, `/pass:${config.password}`], {
              stdio: "ignore",
              windowsHide: true
            });
          } catch (_) {}
        }
      } else {
        // Create a temporary .rdp file
        const cleanPath = config.sharedFolder ? String(config.sharedFolder).trim().replace(/[\/\\]+$/, "") : "";
        let redirectedDriveLetter = "";
        if (cleanPath && fsSync.existsSync(cleanPath)) {
          if (!/^[a-zA-Z]:\\?$/.test(cleanPath)) {
            const letters = "ZYXWVUTSRQPONMLKJIHGFED";
            for (const ch of letters) {
              if (!fsSync.existsSync(`${ch}:\\`)) {
                try {
                  try {
                    execFileSync("subst", [`${ch}:`, "/d"], { stdio: "ignore", windowsHide: true });
                  } catch (_) {}
                  execFileSync("subst", [`${ch}:`, cleanPath], { stdio: "ignore", windowsHide: true });
                  redirectedDriveLetter = `${ch}:`;
                  break;
                } catch (_) {}
              }
            }
          } else {
            redirectedDriveLetter = cleanPath.slice(0, 2);
          }
        }

        const targetHost = String(config.host || "").replace(/.*@/, "");
        if (config.user && config.password) {
          try {
            const userArg = config.domain ? `${config.domain}\\${config.user}` : config.user;
            execFileSync("cmdkey", [`/generic:TERMSRV/${targetHost}`, `/user:${userArg}`, `/pass:${config.password}`], {
              stdio: "ignore",
              windowsHide: true
            });
          } catch (_) {}
        }

        const driveRedirectStr = redirectedDriveLetter ? `${redirectedDriveLetter};*` : "*";
        const tmpDir = os.tmpdir();
        const tmpRdp = path.join(tmpDir, `dmterm-${Date.now()}.rdp`);
        const rdpContent = [
          `full address:s:${targetHost}:${config.port || 3389}`,
          config.user ? `username:s:${config.user}` : "",
          config.domain ? `domain:s:${config.domain}` : "",
          `screen mode id:i:${config.fullscreen ? 2 : 1}`,
          "prompt for credentials:i:0",
          "administrative session:i:0",
          "enablecredsspsupport:i:1",
          "authentication level:i:2",
          "autoreconnection enabled:i:1",
          "redirectclipboard:i:1",
          cleanPath ? `drivestoredirect:s:${driveRedirectStr}` : "",
          cleanPath ? "redirectdrives:i:1" : "",
          cleanPath ? "devicestoredirect:s:*" : "",
          ""
        ].filter(Boolean).join("\r\n");

        fsSync.writeFileSync(tmpRdp, rdpContent, "utf8");
        args = [tmpRdp];
      }
    } else {
      // FreeRDP on Linux: pass password via stdin (/from-stdin) so it is never visible in ps/cmdline
      args = [`/v:${config.host}:${config.port || 3389}`];
      if (config.user) args.push(`/u:${config.user}`);
      if (config.domain) args.push(`/d:${config.domain}`);
      if (config.password) args.push("/from-stdin");
      args.push("/dynamic-resolution");
      args.push("+clipboard");
      args.push("/cert:tofu");
      if (config.title) args.push(`/t:${config.title}`);
      if (config.fullscreen) args.push("/f");
      if (config.sharedFolder) {
        const cleanPath = String(config.sharedFolder).trim().replace(/[\/\\]+$/, "");
        if (cleanPath) {
          const driveName = path.basename(cleanPath) || "shared";
          args.push(`/drive:${driveName},${cleanPath}`);
        }
      }
    }

    const hasStdinPassword = !isWin && Boolean(config.password);
    const child = spawn(execPath, args, {
      detached: true,
      stdio: [hasStdinPassword ? "pipe" : "ignore", "ignore", "ignore"]
    });
    if (hasStdinPassword && child.stdin) {
      try {
        child.stdin.write(`${String(config.password)}\n`);
        child.stdin.end();
      } catch (_) {}
    }
    child.unref();

    return { launched: true, command: execPath };
  } catch (err) {
    return { launched: false, error: String(err?.message || err) };
  }
}

async function handleOpenRdpFile(_evt, req) {
  let targetPath = req?.filePath;

  if (!targetPath) {
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showOpenDialog(win || undefined, {
      title: "Открыть файл подключения RDP (Remote Desktop)",
      properties: ["openFile"],
      filters: [
        { name: "Все файлы (*)", extensions: ["*"] },
        { name: "Файлы RDP (*.rdp, *.txt, *.ini)", extensions: ["rdp", "txt", "ini", "conf"] }
      ]
    });

    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { ok: false, error: "cancelled" };
    }
    targetPath = result.filePaths[0];
  }

  try {
    const raw = await fs.readFile(targetPath, "utf8");
    const config = parseRdpConfig(raw);

    return {
      ok: true,
      filePath: targetPath,
      config
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function handleOpenRdpContent(_evt, req) {
  const content = req?.content;
  if (!content || typeof content !== "string") {
    return { ok: false, error: "Empty content" };
  }

  try {
    const config = parseRdpConfig(content);
    if (req?.title) config.title = req.title;

    const tmpDir = os.tmpdir();
    const safeTitle = (config.title || "rdp-session").replace(/[^a-zA-Z0-9_\u0400-\u04FF-]/g, "_");
    const tmpPath = path.join(tmpDir, `dmterm-${safeTitle}-${Date.now()}.rdp`);
    await fs.writeFile(tmpPath, content, "utf8");

    return {
      ok: true,
      filePath: tmpPath,
      config
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function handleLaunchRdpViewer(_evt, req) {
  const filePath = req?.filePath;
  const config = req?.config || { host: req?.host || "127.0.0.1", port: req?.port || 3389 };
  return launchRdpViewer(filePath, config);
}

module.exports = {
  parseRdpConfig,
  findRdpExecutable,
  launchRdpViewer,
  handleOpenRdpFile,
  handleOpenRdpContent,
  handleLaunchRdpViewer
};
