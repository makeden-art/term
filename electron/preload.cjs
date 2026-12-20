const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  perfFlags: () => ipcRenderer.invoke("app:perfFlags"),
  configLoad: () => ipcRenderer.invoke("config:load"),
  configSave: (req) => ipcRenderer.invoke("config:save", req),
  configSaveWorkspaces: (workspaces) => ipcRenderer.invoke("config:saveWorkspaces", workspaces),
  configSaveUiState: (patch) => ipcRenderer.invoke("config:saveUiState", patch),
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
  transferDecryptExport: (req) => ipcRenderer.invoke("transfer:decryptExport", req),
  transferImportSshConfig: () => ipcRenderer.invoke("transfer:importSshConfig"),
  transferImportCsv: () => ipcRenderer.invoke("transfer:importCsv"),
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
  sftpStat: (req) => ipcRenderer.invoke("sftp:stat", req),
  sftpRename: (req) => ipcRenderer.invoke("sftp:rename", req),
  sftpDelete: (req) => ipcRenderer.invoke("sftp:delete", req),
  sftpMkdir: (req) => ipcRenderer.invoke("sftp:mkdir", req),
  sftpDownloadDirect: (req) => ipcRenderer.invoke("sftp:downloadDirect", req),
  sftpCancelDownload: (req) => ipcRenderer.invoke("sftp:cancelDownload", req),
  onSftpDownloadProgress: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("sftp:downloadProgress", listener);
    return () => ipcRenderer.removeListener("sftp:downloadProgress", listener);
  },
  sftpUploadDirect: (req) => ipcRenderer.invoke("sftp:uploadDirect", req),
  sftpCancelUpload: (req) => ipcRenderer.invoke("sftp:cancelUpload", req),
  onSftpUploadProgress: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("sftp:uploadProgress", listener);
    return () => ipcRenderer.removeListener("sftp:uploadProgress", listener);
  },
  localList: (req) => ipcRenderer.invoke("local:list", req),
  localMkdir: (req) => ipcRenderer.invoke("local:mkdir", req),
  localDelete: (req) => ipcRenderer.invoke("local:delete", req),
  sftpLocalHome: () => ipcRenderer.invoke("sftp:localHome"),
  sftpLocalList: (req) => ipcRenderer.invoke("local:list", req),
  sftpLocalStat: (req) => ipcRenderer.invoke("sftp:localStat", req),
  sftpLocalMkdir: (req) => ipcRenderer.invoke("local:mkdir", req),
  sftpLocalDelete: (req) => ipcRenderer.invoke("local:delete", req),
  sftpLocalRename: (req) => ipcRenderer.invoke("sftp:localRename", req),
  sftpReadRemoteFile: (req) => ipcRenderer.invoke("sftp:readRemoteFile", req),
  sftpWriteRemoteFile: (req) => ipcRenderer.invoke("sftp:writeRemoteFile", req),
  sftpLocalOpenExternal: (req) => ipcRenderer.invoke("sftp:localOpenExternal", req),
  sftpReadLocalFile: (req) => ipcRenderer.invoke("sftp:readLocalFile", req),
  sftpWriteLocalFile: (req) => ipcRenderer.invoke("sftp:writeLocalFile", req),
  logsList: (req) => ipcRenderer.invoke("logs:list", req),
  logsRead: (req) => ipcRenderer.invoke("logs:read", req),
  logsDelete: (req) => ipcRenderer.invoke("logs:delete", req),
  logsClear: (req) => ipcRenderer.invoke("logs:clear", req),
  vncStartProxy: (req) => ipcRenderer.invoke("vnc:startProxy", req),
  vncStopProxy: (req) => ipcRenderer.invoke("vnc:stopProxy", req),
  spiceOpenFile: (req) => ipcRenderer.invoke("spice:openFile", req),
  spiceOpenContent: (req) => ipcRenderer.invoke("spice:openContent", req),
  spiceScanRecent: () => ipcRenderer.invoke("spice:scanRecent"),
  spiceLaunchViewer: (req) => ipcRenderer.invoke("spice:launchViewer", req),
  spiceStartProxy: (req) => ipcRenderer.invoke("spice:startProxy", req),
  spiceStopProxy: (req) => ipcRenderer.invoke("spice:stopProxy", req),
  onSpiceProxyError: (cb) => {
    const handler = (_event, data) => cb(data);
    ipcRenderer.on("spice:proxyError", handler);
    return () => ipcRenderer.removeListener("spice:proxyError", handler);
  },
  rdpOpenFile: (req) => ipcRenderer.invoke("rdp:openFile", req),
  rdpOpenContent: (req) => ipcRenderer.invoke("rdp:openContent", req),
  rdpLaunchViewer: (req) => ipcRenderer.invoke("rdp:launchViewer", req),
  rdpSelectDirectory: () => ipcRenderer.invoke("rdp:selectDirectory"),
  rdpStartProxy: (req) => ipcRenderer.invoke("rdp:startProxy", req),
  rdpStopProxy: (req) => ipcRenderer.invoke("rdp:stopProxy", req),
  onRdpNegotiated: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("rdp:negotiated", listener);
    return () => ipcRenderer.removeListener("rdp:negotiated", listener);
  },
  onRdpProxyError: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("rdp:proxyError", listener);
    return () => ipcRenderer.removeListener("rdp:proxyError", listener);
  },
  rdpTrustCert: (req) => ipcRenderer.invoke("rdp:trustCert", req),
  clipboardReadText: () => ipcRenderer.invoke("clipboard:readText"),
  clipboardWriteText: (text) => ipcRenderer.invoke("clipboard:writeText", text)
});
