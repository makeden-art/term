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

  let zoomSaveTimer = null;
  win.webContents.on("zoom-changed", (event, zoomDirection) => {
     let newZoom = win.webContents.getZoomLevel();
     if (zoomDirection === "in") newZoom += 0.5;
     if (zoomDirection === "out") newZoom -= 0.5;
     
     clearTimeout(zoomSaveTimer);
     zoomSaveTimer = setTimeout(() => {
        readConfig().then(cfg => {
           const config = cfg || { sessions: [] };
           if (config.zoomLevel !== newZoom) {
             config.zoomLevel = newZoom;
             writeConfigFile(config).catch(() => {});
           }
        }).catch(() => {});
     }, 1000);
  });
"""

text = re.sub(r'  // --- Zoom Persistence ---\n  win\.webContents\.on\("did-finish-load", \(\) => \{\n    readConfig\(\)\.then\(cfg => \{\n      if \(cfg && typeof cfg\.zoomLevel === "number"\) \{\n        win\.webContents\.setZoomLevel\(cfg\.zoomLevel\);\n      \}\n    \}\)\.catch\(\(\) => \{\}\);\n  \}\);\n\n  win\.on\("close", \(\) => \{\n    try \{\n      const z = win\.webContents\.getZoomLevel\(\);\n      readConfig\(\)\.then\(cfg => \{\n         const config = cfg \|\| \{ sessions: \[\] \};\n         if \(config\.zoomLevel \!== z\) \{\n           config\.zoomLevel = z;\n           writeConfigFile\(config\)\.catch\(\(\) => \{\}\);\n         \}\n      \}\)\.catch\(\(\) => \{\}\);\n    \} catch \{\}\n  \}\);', replacement, text)

with open('electron/main.cjs', 'w') as f:
    f.write(text)

