import { useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "./models";
import { useI18n } from "./i18n";

type FileItem = {
  name: string;
  type: string; // 'd' for directory, 'f' / '-' for file, 'l' for symlink
  size: number;
  modifyTime: number;
  rightsStr?: string;
};

type SortKey = "name" | "size" | "date";
type SortState = { key: SortKey; dir: "asc" | "desc" };

function sortFileItems(items: FileItem[], sort: SortState): FileItem[] {
  const mult = sort.dir === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const aDir = a.type === "d" ? 0 : 1;
    const bDir = b.type === "d" ? 0 : 1;
    if (aDir !== bDir) return aDir - bDir;
    if (sort.key === "size") {
      const diff = (a.size || 0) - (b.size || 0);
      if (diff !== 0) return diff * mult;
    } else if (sort.key === "date") {
      const diff = (a.modifyTime || 0) - (b.modifyTime || 0);
      if (diff !== 0) return diff * mult;
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) * mult;
  });
}

function nextSortState(prev: SortState, key: SortKey): SortState {
  if (prev.key === key) {
    return { key, dir: prev.dir === "asc" ? "desc" : "asc" };
  }
  return { key, dir: key === "name" ? "asc" : "desc" };
}

type SftpTransferProgress = {
  id: string;
  type: "upload" | "download";
  filename: string;
  transferred: number;
  total: number;
  percent: number;
  speedBytesPerSec: number;
  etaSec: number;
};

export function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${bytesPerSec} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatEta(sec: number, lang: "ru" | "en"): string {
  if (sec <= 0) return "0s";
  if (sec < 60) return lang === "en" ? `${sec}s` : `${sec} сек`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return lang === "en" ? `${m}m ${s}s` : `${m} мин ${s} сек`;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  if (!bytes || isNaN(bytes)) return "—";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(ts: number): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function joinRemotePath(dir: string, name: string): string {
  if (!dir || dir === ".") return name;
  if (dir.endsWith("/")) return `${dir}${name}`;
  return `${dir}/${name}`;
}

function computeNextSelection(
  items: FileItem[],
  currentSelected: string[],
  anchor: string | null,
  clickedName: string,
  e: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }
): { next: string[]; nextAnchor: string } {
  if (e.shiftKey && anchor) {
    const idxA = items.findIndex((x) => x.name === anchor);
    const idxB = items.findIndex((x) => x.name === clickedName);
    if (idxA !== -1 && idxB !== -1) {
      const [start, end] = idxA <= idxB ? [idxA, idxB] : [idxB, idxA];
      return { next: items.slice(start, end + 1).map((x) => x.name), nextAnchor: anchor };
    }
  }
  if (e.ctrlKey || e.metaKey) {
    const exists = currentSelected.includes(clickedName);
    const next = exists ? currentSelected.filter((n) => n !== clickedName) : [...currentSelected, clickedName];
    return { next, nextAnchor: clickedName };
  }
  return { next: [clickedName], nextAnchor: clickedName };
}

export function SftpPanel({
  session,
  sessions = [],
  open = true,
  isTabMode = false,
  onClose
}: {
  session: Session | null;
  sessions?: Session[];
  open?: boolean;
  isTabMode?: boolean;
  onClose?: () => void;
}) {
  // Session selection for remote panel
  const [selectedSessionId, setSelectedSessionId] = useState<string>(session?.id || "");

  useEffect(() => {
    if (session?.id) {
      setSelectedSessionId(session.id);
    } else if (!selectedSessionId && sessions.length > 0) {
      setSelectedSessionId(sessions[0].id);
    }
  }, [session?.id, sessions]);

  const [serverSearch, setServerSearch] = useState<string>("");

  const filteredSessions = useMemo(() => {
    const q = serverSearch.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => {
      const n = (s.name || "").toLowerCase();
      const h = (s.host || "").toLowerCase();
      const u = (s.user || "").toLowerCase();
      return n.includes(q) || h.includes(q) || u.includes(q);
    });
  }, [sessions, serverSearch]);

  const effectiveSession = useMemo(() => {
    const raw = sessions.find((s) => s.id === selectedSessionId) || session;
    if (!raw) return raw;
    if (Array.isArray(raw.jumpProxies) && raw.jumpProxies.length > 0) {
      const resolvedJumps = raw.jumpProxies.map((j) => {
        if (j.linkedSessionId) {
          const linked = sessions.find((x) => x.id === j.linkedSessionId);
          if (linked) {
            return {
              ...j,
              host: linked.host,
              port: linked.port || 22,
              user: linked.user || "",
              identityFile: linked.identityFile || j.identityFile,
              password: linked.password || j.password,
            };
          }
        }
        return j;
      });
      return { ...raw, jumpProxies: resolvedJumps };
    }
    return raw;
  }, [sessions, selectedSessionId, session]);

  // Local state
  const [localPath, setLocalPath] = useState<string>("");
  const [localPathInput, setLocalPathInput] = useState<string>("");
  const [localItems, setLocalItems] = useState<FileItem[]>([]);
  const [selectedLocalNames, setSelectedLocalNames] = useState<string[]>([]);
  const lastLocalAnchorRef = useRef<string | null>(null);
  const selectedLocalName = selectedLocalNames[0] ?? null;
  const [localStatus, setLocalStatus] = useState<string>("Загрузка…");

  // Remote state
  const [remotePath, setRemotePath] = useState<string>(".");
  const [remotePathInput, setRemotePathInput] = useState<string>(".");
  const [remoteItems, setRemoteItems] = useState<FileItem[]>([]);
  const [selectedRemoteNames, setSelectedRemoteNames] = useState<string[]>([]);
  const lastRemoteAnchorRef = useRef<string | null>(null);
  const selectedRemoteName = selectedRemoteNames[0] ?? null;
  const [remoteStatus, setRemoteStatus] = useState<string>("—");
  const [localSort, setLocalSort] = useState<SortState>({ key: "name", dir: "asc" });
  const [remoteSort, setRemoteSort] = useState<SortState>({ key: "name", dir: "asc" });

  const sortedLocalItems = useMemo(() => sortFileItems(localItems, localSort), [localItems, localSort]);
  const sortedRemoteItems = useMemo(() => sortFileItems(remoteItems, remoteSort), [remoteItems, remoteSort]);

  const { lang, t } = useI18n();
  // Transfer action status / toast
  const [transferMessage, setTransferMessage] = useState<string>("");
  const [transferProgress, setTransferProgress] = useState<SftpTransferProgress | null>(null);

  useEffect(() => {
    const unsubDl = window.api?.onSftpDownloadProgress?.((p) => {
      setTransferProgress((prev) => {
        if (prev && prev.id === p.downloadId) {
          return { ...prev, ...p, id: p.downloadId, type: "download", filename: p.filename || prev.filename };
        }
        return {
          id: p.downloadId,
          type: "download",
          filename: p.filename || prev?.filename || "",
          transferred: p.transferred,
          total: p.total,
          percent: p.percent,
          speedBytesPerSec: p.speedBytesPerSec,
          etaSec: p.etaSec
        };
      });
    });

    const unsubUp = window.api?.onSftpUploadProgress?.((p) => {
      setTransferProgress((prev) => {
        if (prev && prev.id === p.uploadId) {
          return { ...prev, ...p, id: p.uploadId, type: "upload", filename: p.filename || prev.filename };
        }
        return {
          id: p.uploadId,
          type: "upload",
          filename: p.filename || prev?.filename || "",
          transferred: p.transferred,
          total: p.total,
          percent: p.percent,
          speedBytesPerSec: p.speedBytesPerSec,
          etaSec: p.etaSec
        };
      });
    });

    return () => {
      unsubDl?.();
      unsubUp?.();
    };
  }, []);

  const [mkdirModal, setMkdirModal] = useState<null | { target: "local" | "remote"; name: string }>(null);
  const [deleteModal, setDeleteModal] = useState<null | { target: "local" | "remote"; name: string; isDir?: boolean }>(null);

  function formatSftpError(err?: string) {
    if (!err) return "Ошибка SFTP";
    if (/no passphrase given|Encrypted private/i.test(err)) {
      return "Ключ зашифрован. Укажите passphrase в настройках сессии";
    }
    return err;
  }

  // Load local items
  async function refreshLocal(targetPath?: string) {
    try {
      setLocalStatus("Чтение…");
      const res = await window.api.localList(targetPath ? { localPath: targetPath } : undefined);
      if (!res?.ok || !res.currentPath) {
        setLocalStatus(res?.error || "Ошибка чтения локального каталога");
        return;
      }
      setLocalPath(res.currentPath);
      setLocalPathInput(res.currentPath);
      setLocalItems(res.items || []);
      setLocalStatus(`${res.items?.length ?? 0} объектов`);
      setSelectedLocalNames([]);
      lastLocalAnchorRef.current = null;
    } catch (e: any) {
      setLocalStatus(String(e?.message || e));
    }
  }

  // Load remote items
  async function refreshRemote(targetPath?: string) {
    if (!effectiveSession?.host) {
      setRemoteItems([]);
      setRemoteStatus("Выберите сессию для подключения");
      return;
    }
    const pathToList = targetPath !== undefined ? targetPath : remotePath;
    setRemoteStatus("Подключение…");
    try {
      const res = await window.api.sftpList({
        session: { ...effectiveSession, password: undefined, privateKey: undefined },
        remotePath: pathToList
      });
      if (!res?.ok) {
        setRemoteItems([]);
        setRemoteStatus(formatSftpError(res?.error));
        return;
      }
      const actualPath = res.currentPath || pathToList;
      setRemotePath(actualPath);
      setRemotePathInput(actualPath);
      setRemoteItems(res.items || []);
      setRemoteStatus(`Подключено: ${res.items?.length ?? 0} объектов`);
      setSelectedRemoteNames([]);
      lastRemoteAnchorRef.current = null;
    } catch (e: any) {
      setRemoteStatus(String(e?.message || e));
    }
  }

  useEffect(() => {
    if (!open) return;
    void refreshLocal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || !effectiveSession?.host) return;
    void refreshRemote(".");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, effectiveSession?.id]);

  // Local navigation
  const openLocalItem = async (item: FileItem) => {
    if (item.type === "d") {
      const sep = localPath.includes("\\") ? "\\" : "/";
      const newPath = localPath.endsWith(sep) ? `${localPath}${item.name}` : `${localPath}${sep}${item.name}`;
      await refreshLocal(newPath);
    } else {
      // Double click on local file -> upload to remote
      await uploadDirect(item.name);
    }
  };

  const goLocalUp = async () => {
    const sep = localPath.includes("\\") ? "\\" : "/";
    const parts = localPath.split(sep).filter(Boolean);
    if (parts.length <= 1) {
      // Root
      await refreshLocal(localPath.includes(":") ? `${parts[0]}\\` : "/");
      return;
    }
    parts.pop();
    const isWin = localPath.includes(":");
    const newPath = isWin ? parts.join("\\") : `/${parts.join("/")}`;
    await refreshLocal(newPath);
  };

  // Remote navigation
  const openRemoteItem = async (item: FileItem) => {
    if (item.type === "d") {
      const newPath = joinRemotePath(remotePath, item.name);
      await refreshRemote(newPath);
    } else {
      // Double click on remote file -> download to local
      await downloadDirect(item.name);
    }
  };

  const goRemoteUp = async () => {
    if (!remotePath || remotePath === "/" || remotePath === ".") return;
    const parts = remotePath.split("/").filter(Boolean);
    parts.pop();
    const newPath = parts.length === 0 ? "/" : `/${parts.join("/")}`;
    await refreshRemote(newPath);
  };

  // Direct Transfers
  const uploadDirect = async (filenames?: string | string[]) => {
    const names = Array.isArray(filenames) ? filenames : filenames ? [filenames] : selectedLocalNames;
    if (names.length === 0 || !effectiveSession?.host) return;
    const sep = localPath.includes("\\") ? "\\" : "/";
    setTransferMessage("");
    let uploadedCount = 0;

    try {
      for (let idx = 0; idx < names.length; idx++) {
        const name = names[idx];
        const fullLocalPath = localPath.endsWith(sep) ? `${localPath}${name}` : `${localPath}${sep}${name}`;
        const uploadId = "up_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
        const label = names.length > 1 ? `[${idx + 1}/${names.length}] ${name}` : name;
        setTransferProgress({
          id: uploadId,
          type: "upload",
          filename: label,
          transferred: 0,
          total: 0,
          percent: 0,
          speedBytesPerSec: 0,
          etaSec: 0
        });

        // eslint-disable-next-line no-await-in-loop
        const res = await window.api.sftpUploadDirect({
          session: { ...effectiveSession, password: undefined, privateKey: undefined },
          localFilePath: fullLocalPath,
          remoteDir: remotePath,
          uploadId
        });
        if (!res?.ok) {
          setTransferProgress(null);
          if (res?.cancelled) {
            setTransferMessage(t("Загрузка отменена", "Upload cancelled"));
          } else {
            setTransferMessage(t(`Ошибка загрузки: ${res?.error || "Неизвестная ошибка"}`, `Upload error: ${res?.error || "Unknown error"}`));
          }
          if (uploadedCount > 0) await refreshRemote(remotePath);
          return;
        }
        uploadedCount++;
      }
      setTransferProgress(null);
      setTransferMessage(
        names.length > 1
          ? t(`Успешно загружено объектов: ${uploadedCount}`, `Successfully uploaded items: ${uploadedCount}`)
          : t(`Успешно загружен: ${names[0]}`, `Successfully uploaded: ${names[0]}`)
      );
      await refreshRemote(remotePath);
    } catch (e: any) {
      setTransferProgress(null);
      setTransferMessage(t(`Ошибка: ${String(e?.message || e)}`, `Error: ${String(e?.message || e)}`));
    }
  };

  const downloadDirect = async (filenames?: string | string[]) => {
    const names = Array.isArray(filenames) ? filenames : filenames ? [filenames] : selectedRemoteNames;
    if (names.length === 0 || !effectiveSession?.host) return;
    setTransferMessage("");
    let downloadedCount = 0;

    try {
      for (let idx = 0; idx < names.length; idx++) {
        const name = names[idx];
        const fullRemotePath = joinRemotePath(remotePath, name);
        const downloadId = "dl_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
        const label = names.length > 1 ? `[${idx + 1}/${names.length}] ${name}` : name;
        setTransferProgress({
          id: downloadId,
          type: "download",
          filename: label,
          transferred: 0,
          total: 0,
          percent: 0,
          speedBytesPerSec: 0,
          etaSec: 0
        });

        // eslint-disable-next-line no-await-in-loop
        const res = await window.api.sftpDownloadDirect({
          session: { ...effectiveSession, password: undefined, privateKey: undefined },
          remotePath: fullRemotePath,
          localDestDir: localPath,
          filename: name,
          downloadId
        });
        if (!res?.ok) {
          setTransferProgress(null);
          if (res?.cancelled) {
            setTransferMessage(t("Скачивание отменено", "Download cancelled"));
          } else {
            setTransferMessage(t(`Ошибка скачивания: ${res?.error || "Неизвестная ошибка"}`, `Download error: ${res?.error || "Unknown error"}`));
          }
          if (downloadedCount > 0) await refreshLocal(localPath);
          return;
        }
        downloadedCount++;
      }
      setTransferProgress(null);
      setTransferMessage(
        names.length > 1
          ? t(`Успешно скачано объектов: ${downloadedCount}`, `Successfully downloaded items: ${downloadedCount}`)
          : t(`Успешно скачан: ${names[0]}`, `Successfully downloaded: ${names[0]}`)
      );
      await refreshLocal(localPath);
    } catch (e: any) {
      setTransferProgress(null);
      setTransferMessage(t(`Ошибка: ${String(e?.message || e)}`, `Error: ${String(e?.message || e)}`));
    }
  };

  const mkdirLocal = () => {
    setMkdirModal({ target: "local", name: "" });
  };

  const mkdirRemote = () => {
    if (!effectiveSession?.host) return;
    setMkdirModal({ target: "remote", name: "" });
  };

  const deleteLocal = (name?: string) => {
    const target = name || selectedLocalName;
    if (!target) return;
    const item = localItems.find((it) => it.name === target);
    setDeleteModal({ target: "local", name: target, isDir: item?.type === "d" });
  };

  const deleteRemote = (name?: string) => {
    const target = name || selectedRemoteName;
    if (!target || !effectiveSession?.host) return;
    const item = remoteItems.find((it) => it.name === target);
    setDeleteModal({ target: "remote", name: target, isDir: item?.type === "d" });
  };

  const onConfirmMkdir = async () => {
    if (!mkdirModal) return;
    const { target, name } = mkdirModal;
    const folderName = name.trim();
    setMkdirModal(null);
    if (!folderName) return;

    if (target === "local") {
      try {
        const res = await window.api.localMkdir({ localDir: localPath, name: folderName });
        if (res?.ok) {
          setTransferMessage(`Папка «${folderName}» создана локально`);
          void refreshLocal(localPath);
        } else {
          setTransferMessage(`Ошибка: ${res?.error || "Не удалось создать"}`);
        }
      } catch (e: any) {
        setTransferMessage(`Ошибка: ${e.message}`);
      }
    } else {
      if (!effectiveSession?.host) return;
      try {
        const res = await window.api.sftpMkdir({
          session: { ...effectiveSession, password: undefined, privateKey: undefined },
          remoteDir: remotePath,
          name: folderName
        });
        if (res?.ok) {
          setTransferMessage(`Папка «${folderName}» создана на сервере`);
          void refreshRemote(remotePath);
        } else {
          setTransferMessage(`Ошибка: ${res?.error || "Не удалось создать"}`);
        }
      } catch (e: any) {
        setTransferMessage(`Ошибка: ${e.message}`);
      }
    }
  };

  const onConfirmDelete = async () => {
    if (!deleteModal) return;
    const { target, name, isDir } = deleteModal;
    setDeleteModal(null);
    if (!name) return;

    if (target === "local") {
      const sep = localPath.includes("\\") ? "\\" : "/";
      const fullPath = localPath.endsWith(sep) ? `${localPath}${name}` : `${localPath}${sep}${name}`;
      try {
        const res = await window.api.localDelete({ localPath: fullPath });
        if (res?.ok) {
          setTransferMessage(`Удалено: ${name}`);
          setSelectedLocalNames([]);
          void refreshLocal(localPath);
        } else {
          setTransferMessage(`Ошибка: ${res?.error || "Не удалось удалить"}`);
        }
      } catch (e: any) {
        setTransferMessage(`Ошибка: ${e.message}`);
      }
    } else {
      if (!effectiveSession?.host) return;
      const fullPath = joinRemotePath(remotePath, name);
      try {
        const res = await window.api.sftpDelete({
          session: { ...effectiveSession, password: undefined, privateKey: undefined },
          remotePath: fullPath,
          isDir: !!isDir
        });
        if (res?.ok) {
          setTransferMessage(`Удалено на сервере: ${name}`);
          setSelectedRemoteNames([]);
          void refreshRemote(remotePath);
        } else {
          setTransferMessage(`Ошибка: ${res?.error || "Не удалось удалить"}`);
        }
      } catch (e: any) {
        setTransferMessage(`Ошибка: ${e.message}`);
      }
    }
  };

  if (!open && !isTabMode) return null;

  return (
    <div
      className="sftpDualPane"
      role="region"
      aria-label="SFTP Dual Pane Manager"
      style={isTabMode ? { position: "relative", width: "100%", height: "100%", zIndex: 1 } : undefined}
    >
      {/* Top Header */}
      <div className="sftpTopBar">
        <div className="sftpTopTitle">
          <span style={{ fontSize: 18 }}>⇄</span>
          <span>{t("Двухпанельный SFTP менеджер", "Dual-Pane SFTP Manager")}</span>
          {transferProgress ? (
            <div className="sftpDownloadProgressPill">
              <span style={{ fontSize: 13 }}>{transferProgress.type === "upload" ? "⬆️" : "⬇️"}</span>
              <span className="sftpDownloadName" title={transferProgress.filename}>
                {transferProgress.filename}
              </span>
              <div className="sftpProgressBarTrack">
                <div className="sftpProgressBarFill" style={{ width: `${transferProgress.percent}%` }} />
              </div>
              <span className="sftpProgressStats">
                <b>{transferProgress.percent}%</b>
                {transferProgress.total > 0 && ` (${formatBytes(transferProgress.transferred)} / ${formatBytes(transferProgress.total)})`}
                {transferProgress.speedBytesPerSec > 0 && ` • ${formatSpeed(transferProgress.speedBytesPerSec)}`}
                {transferProgress.etaSec > 0 && ` • ${t("осталось", "ETA:")} ${formatEta(transferProgress.etaSec, lang)}`}
              </span>
              <button
                type="button"
                className="sftpCancelDownloadBtn"
                onClick={async () => {
                  if (!transferProgress?.id) return;
                  if (transferProgress.type === "upload") {
                    await window.api.sftpCancelUpload({ uploadId: transferProgress.id });
                    setTransferMessage(t("Загрузка отменена", "Upload cancelled"));
                  } else {
                    await window.api.sftpCancelDownload({ downloadId: transferProgress.id });
                    setTransferMessage(t("Скачивание отменено", "Download cancelled"));
                  }
                  setTransferProgress(null);
                }}
                title={transferProgress.type === "upload" ? t("Отменить загрузку", "Cancel upload") : t("Отменить скачивание", "Cancel download")}
              >
                ✕ {t("Отмена", "Cancel")}
              </button>
            </div>
          ) : transferMessage ? (
            <span className="sftpTransferToast">{transferMessage}</span>
          ) : null}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {onClose ? (
            <button
              type="button"
              className="tabActionBtn"
              style={{ fontSize: 12, padding: "5px 12px" }}
              onClick={onClose}
              title="Закрыть SFTP и вернуться к терминалу"
            >
              <span>✕</span>
              <span>Закрыть</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* 50/50 Dual Panes Grid */}
      <div className="sftpPanesGrid">
        {/* Left Pane: Local Computer */}
        <div
          className="sftpPaneCard"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("application/dmterm-sftp")) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            try {
              const raw = e.dataTransfer.getData("application/dmterm-sftp");
              if (!raw) return;
              const data = JSON.parse(raw);
              if (data?.from === "remote") {
                const names = Array.isArray(data.names) ? data.names : data.name ? [data.name] : [];
                if (names.length > 0) void downloadDirect(names);
              }
            } catch {}
          }}
        >
          <div className="sftpPaneHeader">
            <div className="sftpPaneTitleRow">
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                <span>💻</span>
                <span>Локальный компьютер</span>
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <button
                  type="button"
                  className="btn secondary"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => void mkdirLocal()}
                  title="Создать новую папку на локальном компьютере"
                >
                  + Папка
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => void refreshLocal()}
                  title="Домашний каталог"
                >
                  🏠 Дом
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => void goLocalUp()}
                  title="На уровень вверх"
                >
                  ⇪ Вверх
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => void refreshLocal(localPath)}
                  title="Обновить"
                >
                  ⟳
                </button>
              </div>
            </div>
            <div className="sftpPanePathRow">
              <input
                className="sftpPathInput"
                value={localPathInput}
                onChange={(e) => setLocalPathInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void refreshLocal(localPathInput);
                }}
                placeholder="Локальный путь..."
              />
              <button
                type="button"
                className="btn secondary"
                style={{ padding: "3px 10px", fontSize: 11 }}
                onClick={() => void refreshLocal(localPathInput)}
              >
                Перейти
              </button>
            </div>
          </div>

          <div className="sftpTableWrapper">
            <table className="sftpTable">
              <thead>
                <tr>
                  <th
                    style={{ width: "55%", cursor: "pointer", userSelect: "none" }}
                    onClick={() => setLocalSort((s) => nextSortState(s, "name"))}
                  >
                    Имя {localSort.key === "name" ? (localSort.dir === "asc" ? "▲" : "▼") : ""}
                  </th>
                  <th
                    style={{ width: "15%", cursor: "pointer", userSelect: "none" }}
                    onClick={() => setLocalSort((s) => nextSortState(s, "size"))}
                  >
                    Размер {localSort.key === "size" ? (localSort.dir === "asc" ? "▲" : "▼") : ""}
                  </th>
                  <th
                    style={{ width: "30%", cursor: "pointer", userSelect: "none" }}
                    onClick={() => setLocalSort((s) => nextSortState(s, "date"))}
                  >
                    Дата изменения {localSort.key === "date" ? (localSort.dir === "asc" ? "▲" : "▼") : ""}
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedLocalItems.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>
                      Папка пуста или недоступна
                    </td>
                  </tr>
                ) : (
                  sortedLocalItems.map((it) => {
                    const isSelected = selectedLocalNames.includes(it.name);
                    const isDir = it.type === "d";
                    return (
                      <tr
                        key={`local:${it.name}`}
                        className={`sftpTableRow ${isSelected ? "selected" : ""}`}
                        draggable={true}
                        onDragStart={(e) => {
                          const dragNames = selectedLocalNames.includes(it.name) ? selectedLocalNames : [it.name];
                          e.dataTransfer.setData(
                            "application/dmterm-sftp",
                            JSON.stringify({ from: "local", name: it.name, names: dragNames, isDir })
                          );
                        }}
                        onClick={(e) => {
                          const { next, nextAnchor } = computeNextSelection(
                            sortedLocalItems,
                            selectedLocalNames,
                            lastLocalAnchorRef.current,
                            it.name,
                            e
                          );
                          setSelectedLocalNames(next);
                          lastLocalAnchorRef.current = nextAnchor;
                        }}
                        onDoubleClick={() => void openLocalItem(it)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!selectedLocalNames.includes(it.name)) {
                            setSelectedLocalNames([it.name]);
                            lastLocalAnchorRef.current = it.name;
                          }
                        }}
                      >
                        <td style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span>{isDir ? "📁" : "📄"}</span>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", fontWeight: isDir ? 500 : 400 }}>{it.name}</span>
                          </div>
                          {it.rightsStr ? (
                            <div style={{ fontSize: 10, color: "var(--muted, #8b949e)", paddingLeft: 22, fontFamily: "monospace", letterSpacing: 0.5 }}>
                              {it.rightsStr}
                            </div>
                          ) : null}
                        </td>
                        <td>{isDir ? "—" : formatBytes(it.size)}</td>
                        <td>{formatDate(it.modifyTime)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="sftpPaneFooter">
            <span>{localStatus}</span>
            <div style={{ display: "flex", gap: 6 }}>
              {selectedLocalName && (
                <>
                  <button
                    type="button"
                    className="btn secondary"
                    style={{ fontSize: 11, padding: "3px 8px", color: "#ff7b72" }}
                    onClick={() => void deleteLocal()}
                    title="Удалить выбранный локальный файл или папку"
                  >
                    🗑 Удалить
                  </button>
                  <button
                    type="button"
                    className="tabActionBtn active"
                    style={{ fontSize: 11, padding: "3px 10px" }}
                    onClick={() => void uploadDirect()}
                    disabled={!effectiveSession?.host}
                    title="Загрузить выбранные файлы или папки на сервер (или перетащите мышью)"
                  >
                    <span>
                      {selectedLocalNames.length > 1
                        ? `➔ Загрузить (${selectedLocalNames.length})`
                        : "➔ Загрузить на сервер"}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right Pane: Remote SFTP Server */}
        <div
          className="sftpPaneCard"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("application/dmterm-sftp")) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            try {
              const raw = e.dataTransfer.getData("application/dmterm-sftp");
              if (!raw) return;
              const data = JSON.parse(raw);
              if (data?.from === "local") {
                const names = Array.isArray(data.names) ? data.names : data.name ? [data.name] : [];
                if (names.length > 0) void uploadDirect(names);
              }
            } catch {}
          }}
        >
          <div className="sftpPaneHeader">
            <div className="sftpPaneTitleRow" style={{ gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                <span>🌐</span>
                <input
                  placeholder="Поиск сервера..."
                  value={serverSearch}
                  onChange={(e) => setServerSearch(e.target.value)}
                  style={{
                    width: 110,
                    fontSize: 11,
                    padding: "3px 6px",
                    borderRadius: 4,
                    border: "1px solid var(--border)",
                    background: "#161b22",
                    color: "#f0f6fc"
                  }}
                  title="Быстрый поиск серверов в списке"
                />
                <select
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 12,
                    padding: "3px 6px",
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "#161b22",
                    color: "#f0f6fc",
                    cursor: "pointer"
                  }}
                  value={selectedSessionId}
                  onChange={(e) => setSelectedSessionId(e.target.value)}
                >
                  <option value="" style={{ background: "#161b22", color: "#f0f6fc" }}>
                    -- Выберите сервер для SFTP --
                  </option>
                  {filteredSessions.map((s) => (
                    <option key={s.id} value={s.id} style={{ background: "#161b22", color: "#f0f6fc" }}>
                      {s.name || `${s.user ? s.user + "@" : ""}${s.host}`} ({s.host})
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <button
                  type="button"
                  className="btn secondary"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => void mkdirRemote()}
                  disabled={!effectiveSession?.host}
                  title="Создать новую папку на сервере"
                >
                  + Папка
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => void refreshRemote(".")}
                  disabled={!effectiveSession?.host}
                  title="Домашний каталог сервера"
                >
                  ⌂ Дом
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => void goRemoteUp()}
                  disabled={!effectiveSession?.host}
                  title="На уровень вверх"
                >
                  ⇪ Вверх
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => void refreshRemote(remotePath)}
                  disabled={!effectiveSession?.host}
                  title="Обновить"
                >
                  ⟳
                </button>
              </div>
            </div>
            <div className="sftpPanePathRow">
              <input
                className="sftpPathInput"
                value={remotePathInput}
                onChange={(e) => setRemotePathInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void refreshRemote(remotePathInput);
                }}
                disabled={!effectiveSession?.host}
                placeholder="Удалённый путь..."
              />
              <button
                type="button"
                className="btn secondary"
                style={{ padding: "3px 10px", fontSize: 11 }}
                onClick={() => void refreshRemote(remotePathInput)}
                disabled={!effectiveSession?.host}
              >
                Перейти
              </button>
            </div>
          </div>

          <div className="sftpTableWrapper">
            <table className="sftpTable">
              <thead>
                <tr>
                  <th
                    style={{ width: "55%", cursor: "pointer", userSelect: "none" }}
                    onClick={() => setRemoteSort((s) => nextSortState(s, "name"))}
                  >
                    Имя {remoteSort.key === "name" ? (remoteSort.dir === "asc" ? "▲" : "▼") : ""}
                  </th>
                  <th
                    style={{ width: "15%", cursor: "pointer", userSelect: "none" }}
                    onClick={() => setRemoteSort((s) => nextSortState(s, "size"))}
                  >
                    Размер {remoteSort.key === "size" ? (remoteSort.dir === "asc" ? "▲" : "▼") : ""}
                  </th>
                  <th
                    style={{ width: "30%", cursor: "pointer", userSelect: "none" }}
                    onClick={() => setRemoteSort((s) => nextSortState(s, "date"))}
                  >
                    Дата изменения {remoteSort.key === "date" ? (remoteSort.dir === "asc" ? "▲" : "▼") : ""}
                  </th>
                </tr>
              </thead>
              <tbody>
                {!effectiveSession?.host ? (
                  <tr>
                    <td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>
                      Выберите сессию в выпадающем списке сверху для подключения
                    </td>
                  </tr>
                ) : sortedRemoteItems.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>
                      Каталог пуст или нет доступа
                    </td>
                  </tr>
                ) : (
                  sortedRemoteItems.map((it) => {
                    const isSelected = selectedRemoteNames.includes(it.name);
                    const isDir = it.type === "d";
                    return (
                      <tr
                        key={`remote:${it.name}`}
                        className={`sftpTableRow ${isSelected ? "selected" : ""}`}
                        draggable={true}
                        onDragStart={(e) => {
                          const dragNames = selectedRemoteNames.includes(it.name) ? selectedRemoteNames : [it.name];
                          e.dataTransfer.setData(
                            "application/dmterm-sftp",
                            JSON.stringify({ from: "remote", name: it.name, names: dragNames, isDir })
                          );
                        }}
                        onClick={(e) => {
                          const { next, nextAnchor } = computeNextSelection(
                            sortedRemoteItems,
                            selectedRemoteNames,
                            lastRemoteAnchorRef.current,
                            it.name,
                            e
                          );
                          setSelectedRemoteNames(next);
                          lastRemoteAnchorRef.current = nextAnchor;
                        }}
                        onDoubleClick={() => void openRemoteItem(it)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!selectedRemoteNames.includes(it.name)) {
                            setSelectedRemoteNames([it.name]);
                            lastRemoteAnchorRef.current = it.name;
                          }
                        }}
                      >
                        <td style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span>{isDir ? "📁" : "📄"}</span>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", fontWeight: isDir ? 500 : 400 }}>{it.name}</span>
                          </div>
                          {it.rightsStr ? (
                            <div style={{ fontSize: 10, color: "var(--muted, #8b949e)", paddingLeft: 22, fontFamily: "monospace", letterSpacing: 0.5 }}>
                              {it.rightsStr}
                            </div>
                          ) : null}
                        </td>
                        <td>{isDir ? "—" : formatBytes(it.size)}</td>
                        <td>{formatDate(it.modifyTime * 1000)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="sftpPaneFooter">
            <span>{remoteStatus}</span>
            <div style={{ display: "flex", gap: 6 }}>
              {selectedRemoteName && (
                <>
                  <button
                    type="button"
                    className="btn secondary"
                    style={{ fontSize: 11, padding: "3px 8px", color: "#ff7b72" }}
                    onClick={() => void deleteRemote()}
                    disabled={!effectiveSession?.host}
                    title="Удалить выбранный удалённый файл или папку"
                  >
                    🗑 Удалить
                  </button>
                  <button
                    type="button"
                    className="tabActionBtn active"
                    style={{ fontSize: 11, padding: "3px 10px" }}
                    onClick={() => void downloadDirect()}
                    disabled={!effectiveSession?.host}
                    title="Скачать выбранные файлы или папки на компьютер (или перетащите мышью)"
                  >
                    <span>
                      {selectedRemoteNames.length > 1
                        ? `⬅ Скачать (${selectedRemoteNames.length})`
                        : "⬅ Скачать на компьютер"}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {mkdirModal && (
        <div className="modalOverlay" style={{ zIndex: 12000 }}>
          <div className="modal" style={{ maxWidth: 380 }}>
            <div className="modalTitle">
              <b>{mkdirModal.target === "local" ? "Новая локальная папка" : "Новая папка на сервере"}</b>
              <span className="muted" style={{ fontSize: 12 }}>
                {mkdirModal.target === "local" ? localPath : remotePath}
              </span>
            </div>
            <div className="row">
              <div className="field">
                <label>Имя папки</label>
                <input
                  type="text"
                  autoFocus
                  value={mkdirModal.name}
                  onChange={(e) => setMkdirModal({ ...mkdirModal, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void onConfirmMkdir();
                    if (e.key === "Escape") setMkdirModal(null);
                  }}
                  placeholder="например: logs"
                />
              </div>
              <div className="modalActions">
                <button type="button" className="btn secondary" onClick={() => setMkdirModal(null)}>
                  Отмена
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!mkdirModal.name.trim()}
                  onClick={() => void onConfirmMkdir()}
                >
                  Создать
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteModal && (
        <div className="modalOverlay" style={{ zIndex: 12000 }}>
          <div className="modal" style={{ maxWidth: 380 }}>
            <div className="modalTitle">
              <b>Удаление {deleteModal.isDir ? "папки" : "файла"}</b>
              <span className="muted" style={{ fontSize: 12 }}>
                {deleteModal.target === "local" ? "Локальный компьютер" : "Удалённый сервер"}
              </span>
            </div>
            <div className="row">
              <div style={{ fontSize: 13, lineHeight: 1.4, color: "var(--text)" }}>
                Вы действительно хотите удалить <b>«{deleteModal.name}»</b>?
              </div>
              <div className="modalActions">
                <button type="button" className="btn secondary" onClick={() => setDeleteModal(null)}>
                  Отмена
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => void onConfirmDelete()}
                >
                  Удалить
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}