import { useEffect, useMemo, useState } from "react";
import type { Session } from "./models";

type FileItem = {
  name: string;
  type: string; // 'd' for directory, 'f' / '-' for file, 'l' for symlink
  size: number;
  modifyTime: number;
};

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

export function SftpPanel({
  session,
  sessions = [],
  open,
  onClose
}: {
  session: Session | null;
  sessions?: Session[];
  open: boolean;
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

  const effectiveSession = useMemo(() => {
    return sessions.find((s) => s.id === selectedSessionId) || session;
  }, [sessions, selectedSessionId, session]);

  // Local state
  const [localPath, setLocalPath] = useState<string>("");
  const [localPathInput, setLocalPathInput] = useState<string>("");
  const [localItems, setLocalItems] = useState<FileItem[]>([]);
  const [selectedLocalName, setSelectedLocalName] = useState<string | null>(null);
  const [localStatus, setLocalStatus] = useState<string>("Загрузка…");

  // Remote state
  const [remotePath, setRemotePath] = useState<string>(".");
  const [remotePathInput, setRemotePathInput] = useState<string>(".");
  const [remoteItems, setRemoteItems] = useState<FileItem[]>([]);
  const [selectedRemoteName, setSelectedRemoteName] = useState<string | null>(null);
  const [remoteStatus, setRemoteStatus] = useState<string>("—");

  // Transfer action status / toast
  const [transferMessage, setTransferMessage] = useState<string>("");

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
      setSelectedLocalName(null);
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
      setRemotePath(pathToList);
      setRemotePathInput(pathToList);
      setRemoteItems(res.items || []);
      setRemoteStatus(`Подключено: ${res.items?.length ?? 0} объектов`);
      setSelectedRemoteName(null);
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
    const parts = remotePath.split("/").filter(Boolean);
    parts.pop();
    const newPath = parts.length ? `/${parts.join("/")}` : ".";
    await refreshRemote(newPath);
  };

  // Direct Transfers
  const uploadDirect = async (filename?: string) => {
    const name = filename || selectedLocalName;
    if (!name || !effectiveSession?.host) return;
    const sep = localPath.includes("\\") ? "\\" : "/";
    const fullLocalPath = localPath.endsWith(sep) ? `${localPath}${name}` : `${localPath}${sep}${name}`;
    setTransferMessage(`Загрузка ${name} на сервер…`);
    try {
      const res = await window.api.sftpUploadDirect({
        session: { ...effectiveSession, password: undefined, privateKey: undefined },
        localFilePath: fullLocalPath,
        remoteDir: remotePath
      });
      if (!res?.ok) {
        setTransferMessage(`Ошибка загрузки: ${res?.error || "Неизвестная ошибка"}`);
        return;
      }
      setTransferMessage(`Успешно загружен: ${name}`);
      await refreshRemote(remotePath);
    } catch (e: any) {
      setTransferMessage(`Ошибка: ${String(e?.message || e)}`);
    }
  };

  const downloadDirect = async (filename?: string) => {
    const name = filename || selectedRemoteName;
    if (!name || !effectiveSession?.host) return;
    const fullRemotePath = joinRemotePath(remotePath, name);
    setTransferMessage(`Скачивание ${name} на компьютер…`);
    try {
      const res = await window.api.sftpDownloadDirect({
        session: { ...effectiveSession, password: undefined, privateKey: undefined },
        remotePath: fullRemotePath,
        localDestDir: localPath,
        filename: name
      });
      if (!res?.ok) {
        setTransferMessage(`Ошибка скачивания: ${res?.error || "Неизвестная ошибка"}`);
        return;
      }
      setTransferMessage(`Успешно скачан: ${name}`);
      await refreshLocal(localPath);
    } catch (e: any) {
      setTransferMessage(`Ошибка: ${String(e?.message || e)}`);
    }
  };

  if (!open) return null;

  return (
    <div className="sftpDualPane" role="region" aria-label="SFTP Dual Pane Manager">
      {/* Top Header */}
      <div className="sftpTopBar">
        <div className="sftpTopTitle">
          <span style={{ fontSize: 18 }}>⇄</span>
          <span>Двухпанельный SFTP менеджер</span>
          {transferMessage && (
            <span className="sftpTransferToast">{transferMessage}</span>
          )}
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
        <div className="sftpPaneCard">
          <div className="sftpPaneHeader">
            <div className="sftpPaneTitleRow">
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                <span>💻</span>
                <span>Локальный компьютер</span>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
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
                  <th style={{ width: "55%" }}>Имя</th>
                  <th style={{ width: "15%" }}>Размер</th>
                  <th style={{ width: "30%" }}>Дата изменения</th>
                </tr>
              </thead>
              <tbody>
                {localItems.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>
                      Папка пуста или недоступна
                    </td>
                  </tr>
                ) : (
                  localItems.map((it) => {
                    const isSelected = selectedLocalName === it.name;
                    const isDir = it.type === "d";
                    return (
                      <tr
                        key={`local:${it.name}`}
                        className={`sftpTableRow ${isSelected ? "selected" : ""}`}
                        onClick={() => setSelectedLocalName(it.name)}
                        onDoubleClick={() => void openLocalItem(it)}
                      >
                        <td style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                          <span>{isDir ? "📁" : "📄"}</span>
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{it.name}</span>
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
            {selectedLocalName && (
              <button
                type="button"
                className="tabActionBtn active"
                style={{ fontSize: 11, padding: "3px 10px" }}
                onClick={() => void uploadDirect()}
                disabled={!effectiveSession?.host}
                title="Загрузить выбранный файл в текущий каталог сервера"
              >
                <span>➔ Загрузить на сервер</span>
              </button>
            )}
          </div>
        </div>

        {/* Right Pane: Remote SFTP Server */}
        <div className="sftpPaneCard">
          <div className="sftpPaneHeader">
            <div className="sftpPaneTitleRow">
              <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                <span>🌐</span>
                <select
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 12,
                    padding: "3px 6px",
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "rgba(0,0,0,0.15)",
                    color: "inherit"
                  }}
                  value={selectedSessionId}
                  onChange={(e) => setSelectedSessionId(e.target.value)}
                >
                  <option value="">-- Выберите сервер для SFTP --</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name || `${s.user ? s.user + "@" : ""}${s.host}`} ({s.host})
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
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
                  <th style={{ width: "55%" }}>Имя</th>
                  <th style={{ width: "15%" }}>Размер</th>
                  <th style={{ width: "30%" }}>Дата изменения</th>
                </tr>
              </thead>
              <tbody>
                {!effectiveSession?.host ? (
                  <tr>
                    <td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>
                      Выберите сессию в выпадающем списке сверху для подключения
                    </td>
                  </tr>
                ) : remoteItems.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>
                      Каталог пуст или нет доступа
                    </td>
                  </tr>
                ) : (
                  remoteItems.map((it) => {
                    const isSelected = selectedRemoteName === it.name;
                    const isDir = it.type === "d";
                    return (
                      <tr
                        key={`remote:${it.name}`}
                        className={`sftpTableRow ${isSelected ? "selected" : ""}`}
                        onClick={() => setSelectedRemoteName(it.name)}
                        onDoubleClick={() => void openRemoteItem(it)}
                      >
                        <td style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                          <span>{isDir ? "📁" : "📄"}</span>
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{it.name}</span>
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
            {selectedRemoteName && (
              <button
                type="button"
                className="tabActionBtn active"
                style={{ fontSize: 11, padding: "3px 10px" }}
                onClick={() => void downloadDirect()}
                disabled={!effectiveSession?.host}
                title="Скачать выбранный файл в текущий каталог компьютера"
              >
                <span>⬅ Скачать на компьютер</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}