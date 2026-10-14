import { useEffect, useMemo, useState } from "react";
import type { Session } from "./models";

type Item = {
  name: string;
  type: string;
  size: number;
  modifyTime: number;
};

function joinPath(dir: string, name: string) {
  if (!dir || dir === ".") return `./${name}`;
  if (dir.endsWith("/")) return `${dir}${name}`;
  return `${dir}/${name}`;
}

export function SftpPanel({ session, open, onClose }: { session: Session | null; open: boolean; onClose?: () => void }) {
  const [remotePath, setRemotePath] = useState<string>(".");
  const [items, setItems] = useState<Item[]>([]);
  const [status, setStatus] = useState<string>("—");
  const canUse = useMemo(() => !!session?.host, [session]);

  function formatSftpError(err?: string) {
    if (!err) return "Ошибка SFTP";
    if (/no passphrase given|Encrypted private/i.test(err)) {
      return "Ключ зашифрован. Укажите passphrase в настройках сессии";
    }
    return err;
  }

  async function refresh() {
    if (!session) return;
    setStatus("Подключаюсь…");
    const res = await window.api.sftpList({ session: { ...session, password: undefined, privateKey: undefined }, remotePath });
    if (!res?.ok) {
      setItems([]);
      setStatus(formatSftpError(res?.error));
      return;
    }
    setItems(res.items || []);
    setStatus(`OK: ${res.items?.length ?? 0} объектов`);
  }

  useEffect(() => {
    setItems([]);
    setStatus("—");
    setRemotePath(".");
  }, [session?.id]);

  useEffect(() => {
    if (!canUse) return;
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUse]);

  const onOpen = async (it: Item) => {
    if (!session) return;
    if (it.type === "d") {
      const p = joinPath(remotePath, it.name);
      setRemotePath(p);
      setStatus("…");
      const res = await window.api.sftpList({ session: { ...session, password: undefined, privateKey: undefined }, remotePath: p });
      if (!res?.ok) {
        setStatus(res?.error || "Ошибка SFTP");
        return;
      }
      setItems(res.items || []);
      setStatus(`OK: ${res.items?.length ?? 0} объектов`);
    }
  };

  const onDownload = async (it: Item) => {
    if (!session) return;
    if (it.type === "d") return;
    setStatus("Скачиваю…");
    const p = joinPath(remotePath, it.name);
    const res = await window.api.sftpDownload({
      session: { ...session, password: undefined, privateKey: undefined },
      remotePath: p,
      filename: it.name
    });
    if (!res?.ok) {
      setStatus(res?.error || "Ошибка скачивания");
      return;
    }
    setStatus("Скачано");
  };

  const onUpload = async () => {
    if (!session) return;
    setStatus("Загружаю…");
    const res = await window.api.sftpUpload({ session: { ...session, password: undefined, privateKey: undefined }, remoteDir: remotePath });
    if (!res?.ok) {
      setStatus(res?.error || "Ошибка загрузки");
      return;
    }
    setStatus("Загружено");
    await refresh();
  };

  const goUp = async () => {
    if (!session) return;
    const parts = remotePath.split("/").filter(Boolean);
    parts.pop();
    const p = parts.length ? `/${parts.join("/")}` : ".";
    setRemotePath(p);
    setStatus("…");
    const res = await window.api.sftpList({ session: { ...session, password: undefined, privateKey: undefined }, remotePath: p });
    if (!res?.ok) {
      setStatus(res?.error || "Ошибка SFTP");
      return;
    }
    setItems(res.items || []);
    setStatus(`OK: ${res.items?.length ?? 0} объектов`);
  };

  return (
    <div className={`rightDrawer sftp ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="commandsDrawerHeader">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div className="muted" style={{ fontSize: 12 }}>
            SFTP
          </div>
          {onClose ? (
            <button className="iconBtn" title="Закрыть SFTP" aria-label="Закрыть SFTP" onClick={onClose}>
              <span className="icon">×</span>
            </button>
          ) : null}
        </div>
        <div className="pathRow">
          <input
            value={remotePath}
            onChange={(e) => setRemotePath(e.target.value)}
            placeholder="remote path"
          />
          <button className="btn secondary" onClick={() => void refresh()} disabled={!session}>
            Обновить
          </button>
        </div>
        <div className="btnRow">
          <button className="btn secondary" onClick={() => void goUp()} disabled={!session}>
            Вверх
          </button>
          <button className="btn" onClick={() => void onUpload()} disabled={!session}>
            Upload…
          </button>
        </div>
      </div>

      <div className="fileList" aria-disabled={!session}>
        {!session ? (
          <div className="fileItem">
            <div className="muted">Выберите сессию для SFTP</div>
            <span className="pill">—</span>
          </div>
        ) : items.length === 0 ? (
          <div className="fileItem">
            <div className="muted">Пусто или нет доступа</div>
            <span className="pill">—</span>
          </div>
        ) : (
          items.map((it) => (
            <div
              key={`${it.type}:${it.name}`}
              className="fileItem"
              onDoubleClick={() => void onOpen(it)}
              title="Двойной клик: открыть папку"
            >
              <div style={{ display: "flex", gap: 8, alignItems: "center", minWidth: 0 }}>
                <span className="pill">{it.type === "d" ? "DIR" : "FILE"}</span>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{it.name}</span>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {it.type !== "d" ? (
                  <button className="btn secondary" onClick={() => void onDownload(it)}>
                    Download…
                  </button>
                ) : (
                  <span className="pill">enter</span>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="status">
        <span className="muted">{status}</span>
        <span className="muted">
          {session ? `${session.user ? session.user + "@" : ""}${session.host}` : "—"}
        </span>
      </div>
    </div>
  );
}