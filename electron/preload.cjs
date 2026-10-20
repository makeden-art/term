const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  perfFlags: () => ipcRenderer.invoke("app:perfFlags"),
  configLoad: () => ipcRenderer.invoke("config:load"),
  configSave: (req) => ipcRenderer.invoke("config:save", req),
  vaultStatus: () => ipcRenderer.invoke("vault:status"),
  vaultSetup: (req) => ipcRenderer.invoke("vault:setup", req),
  vaultUnlock: (req) => ipcRenderer.invoke("vault:unlock", req),
  vaultLock: () => ipcRenderer.invoke("vault:lock"),
  vaultChangePassword: (req) => ipcRenderer.invoke("vault:changePassword", req),
  vaultGetSessionSecrets: (req) => ipcRenderer.invoke("vault:getSessionSecrets", req),
  vaultSetSessionSecrets: (req) => ipcRenderer.invoke("vault:setSessionSecrets", req),
  vaultClearCredPassword: (req) => ipcRenderer.invoke("vault:clearCredPassword", req),
  windowExitFullscreen: () => ipcRenderer.invoke("window:exit-fullscreen"),
  screenLockIdleSec: () => ipcRenderer.invoke("screenLock:idleSec"),
  transferExport: (req) => ipcRenderer.invoke("transfer:export", req),
  transferImport: () => ipcRenderer.invoke("transfer:import"),
  ptyStart: (req) => ipcRenderer.invoke("pty:start", req),
  ptyWrite: (req) => ipcRenderer.invoke("pty:write", req),
  ptyResize: (req) => ipcRenderer.invoke("pty:resize", req),
  ptyKill: (req) => ipcRenderer.invoke("pty:kill", req),
  onPtyData: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("pty:data", listener);
    return () => ipcRenderer.removeListener("pty:data", listener);
  },
  onPtyExit: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("pty:exit", listener);
    return () => ipcRenderer.removeListener("pty:exit", listener);
  },
  onSshAutoPassword: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("ssh:autoPassword", listener);
    return () => ipcRenderer.removeListener("ssh:autoPassword", listener);
  },
  onAppWarn: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("app:warn", listener);
    return () => ipcRenderer.removeListener("app:warn", listener);
  },
  menuPopup: (req) => ipcRenderer.invoke("menu:popup", req),
  menuCommand: (req) => ipcRenderer.invoke("menu:command", req),
  sshListIdentityFiles: () => ipcRenderer.invoke("ssh:listIdentityFiles"),
  sshGenerateKey: (req) => ipcRenderer.invoke("ssh:generateKey", req),
  sshReadPublicKey: (req) => ipcRenderer.invoke("ssh:readPublicKey", req),
  sshPickIdentityFile: () => ipcRenderer.invoke("ssh:pickIdentityFile"),
  sftpList: (req) => ipcRenderer.invoke("sftp:list", req),
  sftpDownload: (req) => ipcRenderer.invoke("sftp:download", req),
  sftpUpload: (req) => ipcRenderer.invoke("sftp:upload", req),
  localList: (req) => ipcRenderer.invoke("local:list", req),
  sftpDownloadDirect: (req) => ipcRenderer.invoke("sftp:downloadDirect", req),
  sftpUploadDirect: (req) => ipcRenderer.invoke("sftp:uploadDirect", req),
  sftpMkdir: (req) => ipcRenderer.invoke("sftp:mkdir", req),
  sftpDelete: (req) => ipcRenderer.invoke("sftp:delete", req),
  localMkdir: (req) => ipcRenderer.invoke("local:mkdir", req),
  localDelete: (req) => ipcRenderer.invoke("local:delete", req),
  logsList: (req) => ipcRenderer.invoke("logs:list", req),
  logsRead: (req) => ipcRenderer.invoke("logs:read", req),
  logsDelete: (req) => ipcRenderer.invoke("logs:delete", req),
  logsClear: (req) => ipcRenderer.invoke("logs:clear", req)
});

