import re

with open('electron/main.cjs', 'r') as f:
    text = f.read()

replacement = """  // --- Zoom Persistence ---
  const saveZoom = () => {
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
  };

  win.webContents.on("did-finish-load", () => {
    readConfig().then(cfg => {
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
"""

text = re.sub(r'  // --- Zoom Persistence ---\n  win\.webContents\.on\("did-finish-load".*?  \}\);\n', replacement, text, flags=re.DOTALL)

with open('electron/main.cjs', 'w') as f:
    f.write(text)

