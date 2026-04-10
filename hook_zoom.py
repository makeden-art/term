import re

with open('electron/main.cjs', 'r') as f:
    text = f.read()

replacement = """  // --- Zoom Persistence ---
  win.webContents.on("did-finish-load", () => {
    readConfig().then(cfg => {
      if (cfg && typeof cfg.zoomLevel === "number") {
        win.webContents.setZoomLevel(cfg.zoomLevel);
      }
    }).catch(() => {});
  });

  win.on("close", () => {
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

}

ipcMain.handle("menu:popup","""

text = re.sub(r'  \} catch \{\}\n\}\n\nipcMain\.handle\("menu:popup",', replacement, text)

with open('electron/main.cjs', 'w') as f:
    f.write(text)

