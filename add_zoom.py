import re

with open('electron/main.cjs', 'r') as f:
    text = f.read()

# 1. Restore zoom on load inside createWindow
replacement_load = """  win.webContents.on("did-finish-load", () => {
    readConfig().then(cfg => {
      if (cfg && typeof cfg.zoomLevel === "number") {
        win.webContents.setZoomLevel(cfg.zoomLevel);
      }
    }).catch(() => {});
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL"""

text = re.sub(r'  const devUrl = process\.env\.VITE_DEV_SERVER_URL', replacement_load, text)

# 2. Save zoom on close
replacement_close = """  win.on("close", () => {
    try {
      const z = win.webContents.getZoomLevel();
      readConfig().then(cfg => {
         const config = cfg || { sessions: [] };
         if (config.zoomLevel !== z) {
           config.zoomLevel = z;
           writeConfigFile(config).catch(() => {});
         }
      }).catch(() => {});
    } catch {}
  });

  return win;
}"""

text = re.sub(r'  return win;\n\}', replacement_close, text)

with open('electron/main.cjs', 'w') as f:
    f.write(text)

