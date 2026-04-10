import re

with open('electron/main.cjs', 'r') as f:
    text = f.read()

replacement = """    if (c === "view:resetZoom") { 
       wc.setZoomLevel(0); 
       readConfig().then(cfg => { const c = cfg || { sessions: [] }; c.zoomLevel = 0; writeConfigFile(c).catch(()=>{}); }).catch(()=>{});
       return { ok: true }; 
    }
    if (c === "view:zoomIn") { 
       const z = wc.getZoomLevel() + 0.5; wc.setZoomLevel(z); 
       readConfig().then(cfg => { const c = cfg || { sessions: [] }; c.zoomLevel = z; writeConfigFile(c).catch(()=>{}); }).catch(()=>{});
       return { ok: true }; 
    }
    if (c === "view:zoomOut") { 
       const z = wc.getZoomLevel() - 0.5; wc.setZoomLevel(z); 
       readConfig().then(cfg => { const c = cfg || { sessions: [] }; c.zoomLevel = z; writeConfigFile(c).catch(()=>{}); }).catch(()=>{});
       return { ok: true }; 
    }"""

text = re.sub(r'    if \(c === "view:resetZoom"\) \{ wc\.setZoomLevel\(0\); setTimeout\(saveZoom, 500\); return \{ ok: true \}; \}\n    if \(c === "view:zoomIn"\) \{ wc\.setZoomLevel\(wc\.getZoomLevel\(\) \+ 0\.5\); setTimeout\(saveZoom, 500\); return \{ ok: true \}; \}\n    if \(c === "view:zoomOut"\) \{ wc\.setZoomLevel\(wc\.getZoomLevel\(\) - 0\.5\); setTimeout\(saveZoom, 500\); return \{ ok: true \}; \}', replacement, text)

with open('electron/main.cjs', 'w') as f:
    f.write(text)

