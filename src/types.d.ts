import type { Session, Workspace } from "./ui/models";
export {};

declare global {
  interface Window {
    api: {
      perfFlags: () => Promise<{ perf?: boolean; mainPerfLogPath?: string }>;
      configLoad: () => Promise<{
        ok: boolean;
        groups: string[];
        sessions: Session[];
        workspaces?: Workspace[];
        uiState?: Record<string, any>;
        vault: { exists: boolean; unlocked: boolean; legacyImportAvailable?: boolean };
      }>;
      configSave: (req: {
        groups?: string[];
        sessions?: Session[];
        workspaces?: Workspace[];
        uiState?: Record<string, any>;
      }) => Promise<{
        ok: boolean;
        vault?: { exists: boolean; unlocked: boolean };
        error?: string;
      }>;
      configSaveWorkspaces: (workspaces: Workspace[]) => Promise<{ ok: boolean; error?: string }>;
      configSaveUiState: (patch: Record<string, any>) => Promise<{ ok: boolean; error?: string }>;
      vaultStatus: () => Promise<{ ok: boolean; exists: boolean; unlocked: boolean }>;
      vaultSetup: (req: { password: string }) => Promise<{ ok: boolean; exists?: boolean; unlocked?: boolean; error?: string }>;
      vaultUnlock: (req: { password: string }) => Promise<{ ok: boolean; exists?: boolean; unlocked?: boolean; error?: string }>;
      vaultLock: () => Promise<{ ok: boolean; exists?: boolean; unlocked?: boolean; error?: string }>;
      vaultChangePassword: (req: { oldPassword: string; newPassword: string }) => Promise<{ ok: boolean; error?: string }>;
      vaultGetSessionSecrets: (req: { sessionId: string; targetUserHost?: string; jumpUserHost?: string }) => Promise<{
        ok: boolean;
        secrets?: { password: string; jumpPassword: string; privateKey: string; keyPassphrase?: string };
        error?: string;
      }>;
      vaultSetSessionSecrets: (req: {
        sessionId: string;
        password?: string;
        jumpPassword?: string;
        privateKey?: string;
        keyPassphrase?: string;
        targetUserHost?: string;
        jumpUserHost?: string;
      }) => Promise<{ ok: boolean; error?: string }>;
      vaultClearCredPassword: (req: { userHost: string }) => Promise<{ ok: boolean; error?: string }>;
      windowExitFullscreen: () => Promise<{ ok: boolean }>;
      screenLockIdleSec: () => Promise<{ ok: boolean; sec?: number; error?: string }>;
      transferExport: (req: { data: any; defaultName?: string; password?: string }) => Promise<{ ok: boolean; path?: string; error?: string }>;
      transferImport: () => Promise<
        | { ok: true; path: string; data?: any; encrypted?: boolean; envelope?: any }
        | { ok: false; path?: string; data?: any; error?: string }
      >;
      transferDecryptExport: (req: { envelope: any; password: string }) => Promise<
        | { ok: true; data: any }
        | { ok: false; error?: string }
      >;
      transferImportSshConfig: () => Promise<
        | { ok: true; path: string; sessions: any[] }
        | { ok: false; path?: string; sessions?: any[]; error?: string }
      >;
      transferImportCsv: () => Promise<
        | { ok: true; path: string; content: string }
        | { ok: false; error?: string }
      >;
      ptyStart: (req: {
        cols: number;
        rows: number;
        session?: Partial<Session>;
      }) => Promise<{ id: string }>;
      ptyWrite: (req: { id: string; data: string }) => Promise<void>;
      ptyResize: (req: { id: string; cols: number; rows: number }) => Promise<void>;
      ptyKill: (req: { id: string }) => Promise<void>;
      onPtyData: (cb: (payload: { id: string; data: string }) => void) => () => void;
      onPtyExit: (cb: (payload: { id: string; exitCode?: number; signal?: number; connectionLost?: boolean }) => void) => () => void;
      onSshAutoPassword: (cb: (payload: { ptyId: string; userHost?: string }) => void) => () => void;
      onAppWarn: (cb: (payload: { kind?: string; message?: string }) => void) => () => void;
      menuPopup: (req: { menuId: "file" | "edit" | "view" | "window" | "help"; x: number; y: number }) => Promise<{ ok: boolean }>;
      menuCommand: (req: { cmd: string }) => Promise<{ ok: boolean }>;
      sshListIdentityFiles: () => Promise<{ ok: boolean; files?: { path: string; name: string }[]; dir?: string; error?: string }>;
      sshGenerateKey: (req: { keyName: string; keyType?: string; passphrase?: string }) => Promise<{ ok: boolean; path?: string; name?: string; error?: string }>;
      sshReadPublicKey: (req: { keyPath: string }) => Promise<{ ok: boolean; content?: string; error?: string }>;
      sshPickIdentityFile: () => Promise<{ ok: boolean; path?: string; error?: string }>;
      sftpList: (req: { session: Session; remotePath: string }) => Promise<any>;
      sftpDownload: (req: { session: Session; remotePath: string; filename?: string }) => Promise<any>;
      sftpUpload: (req: { session: Session; remoteDir: string }) => Promise<any>;
      localList: (req?: { localPath?: string }) => Promise<{ ok: boolean; currentPath?: string; items?: { name: string; type: string; size: number; modifyTime: number; rightsStr?: string }[]; error?: string }>;
      sftpDownloadDirect: (req: { session: Session; remotePath: string; localDestDir: string; filename: string; downloadId?: string }) => Promise<{ ok: boolean; path?: string; error?: string; cancelled?: boolean; downloadId?: string }>;
      sftpCancelDownload: (req: { downloadId: string }) => Promise<{ ok: boolean; error?: string }>;
      onSftpDownloadProgress: (cb: (data: { downloadId: string; filename?: string; transferred: number; total: number; percent: number; speedBytesPerSec: number; etaSec: number }) => void) => () => void;
      sftpUploadDirect: (req: { session: Session; localFilePath: string; remoteDir: string; uploadId?: string }) => Promise<{ ok: boolean; remotePath?: string; error?: string; cancelled?: boolean; uploadId?: string }>;
      sftpCancelUpload: (req: { uploadId: string }) => Promise<{ ok: boolean; error?: string }>;
      onSftpUploadProgress: (cb: (data: { uploadId: string; filename?: string; transferred: number; total: number; percent: number; speedBytesPerSec: number; etaSec: number }) => void) => () => void;
      sftpMkdir: (req: { session: Session; remoteDir: string; name: string }) => Promise<{ ok: boolean; remotePath?: string; error?: string }>;
      sftpDelete: (req: { session: Session; remotePath: string; isDir?: boolean }) => Promise<{ ok: boolean; error?: string }>;
      localMkdir: (req: { localDir: string; name: string }) => Promise<{ ok: boolean; path?: string; error?: string }>;
      localDelete: (req: { localPath: string }) => Promise<{ ok: boolean; error?: string }>;
      logsList: (req?: { sessionId?: string }) => Promise<{
        ok: boolean;
        logs?: Array<{
          id: string;
          sessionId: string;
          sessionName: string;
          host: string;
          user: string;
          startTime: number;
          endTime: number;
          durationSec: number;
          linesCount: number;
          sizeBytes: number;
        }>;
        error?: string;
      }>;
      logsRead: (req: { logId: string }) => Promise<{
        ok: boolean;
        log?: {
          id: string;
          sessionId: string;
          sessionName: string;
          host: string;
          user: string;
          startTime: number;
          endTime: number;
          durationSec: number;
          linesCount: number;
          text: string;
        };
        error?: string;
      }>;
      logsDelete: (req: { logId?: string; logIds?: string[] }) => Promise<{ ok: boolean; count?: number; error?: string }>;
      logsClear: (req?: { sessionId?: string }) => Promise<{ ok: boolean; error?: string }>;
    };
  }
}
