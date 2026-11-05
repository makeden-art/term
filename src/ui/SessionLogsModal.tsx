import { useEffect, useMemo, useState } from "react";
import type { Session } from "./models";
import { useI18n } from "./i18n";

type LogMeta = {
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
};

type FullLog = LogMeta & {
  text: string;
};

function formatDuration(sec: number, lang: "ru" | "en"): string {
  if (sec < 60) {
    return lang === "en" ? `${sec}s` : `${sec} сек`;
  }
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return lang === "en" ? `${m}m ${s}s` : `${m} мин ${s} сек`;
}

function formatDate(ts: number, lang: "ru" | "en"): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return d.toLocaleString(lang === "en" ? "en-US" : "ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

export function SessionLogsModal({
  open,
  initialSessionId,
  sessions = [],
  onClose
}: {
  open: boolean;
  initialSessionId?: string;
  sessions?: Session[];
  onClose: () => void;
}) {
  const { lang, t } = useI18n();
  const [filterSessionId, setFilterSessionId] = useState<string>(initialSessionId || "");
  const [logs, setLogs] = useState<LogMeta[]>([]);
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);
  const [activeLog, setActiveLog] = useState<FullLog | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingText, setLoadingText] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [inLogSearch, setInLogSearch] = useState<string>("");
  const [toast, setToast] = useState<string>("");
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [selectedLogIds, setSelectedLogIds] = useState<Set<string>>(new Set());

  const handleDeleteSelected = async () => {
    if (selectedLogIds.size === 0) return;
    const confirmPrompt = t(
      `Удалить выбранные записи (${selectedLogIds.size} шт.)?`,
      `Delete selected logs (${selectedLogIds.size})?`
    );
    if (!window.confirm(confirmPrompt)) return;
    const res = await window.api.logsDelete({ logIds: Array.from(selectedLogIds) });
    if (res?.ok) {
      setToast(t(`Удалено записей: ${res.count || selectedLogIds.size}`, `Deleted logs: ${res.count || selectedLogIds.size}`));
      window.setTimeout(() => setToast(""), 1500);
      setSelectedLogIds(new Set());
      void loadLogs();
    }
  };

  const handleExportSelected = async () => {
    if (selectedLogIds.size === 0) return;
    setToast(t("Подготовка экспорта...", "Preparing export..."));
    try {
      const ids = Array.from(selectedLogIds);
      const readPromises = ids.map((id) => window.api.logsRead({ logId: id }));
      const results = await Promise.all(readPromises);
      const validLogs: FullLog[] = [];
      for (const res of results) {
        if (res?.ok && res.log) validLogs.push(res.log);
      }
      if (validLogs.length === 0) {
        setToast(t("Нет данных для экспорта", "No data to export"));
        return;
      }
      validLogs.sort((a, b) => b.startTime - a.startTime);

      const parts: string[] = [];
      for (const l of validLogs) {
        const header = [
          "================================================================================",
          ` СЕССИЯ: ${l.sessionName || l.host || "unknown"} (${l.host || "local"})`,
          ` Пользователь: ${l.user || "-"} | ID сессии: ${l.sessionId || "-"}`,
          ` Начало: ${formatDate(l.startTime, lang)} | Длительность: ${formatDuration(l.durationSec, lang)} | Строк: ${l.linesCount}`,
          "================================================================================"
        ].join("\n");
        parts.push(`${header}\n\n${l.text || ""}\n`);
      }

      const combinedText = parts.join("\n\n");
      const blob = new Blob([combinedText], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const dateStr = new Date().toISOString().slice(0, 10);
      a.download = `dmterm_logs_exported_${dateStr}_${validLogs.length}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      setToast(t(`Экспортировано записей: ${validLogs.length}`, `Exported logs: ${validLogs.length}`));
      window.setTimeout(() => setToast(""), 1500);
    } catch (err: any) {
      console.error("Failed to export selected logs:", err);
      setToast(t("Ошибка экспорта", "Export failed"));
    }
  };

  const toggleSelectAll = () => {
    if (selectedLogIds.size === filteredLogs.length && filteredLogs.length > 0) {
      setSelectedLogIds(new Set());
    } else {
      setSelectedLogIds(new Set(filteredLogs.map((l) => l.id)));
    }
  };

  useEffect(() => {
    if (initialSessionId) {
      setFilterSessionId(initialSessionId);
    }
  }, [initialSessionId]);

  const loadLogs = async () => {
    setLoading(true);
    try {
      const res = await window.api.logsList(filterSessionId ? { sessionId: filterSessionId } : undefined);
      if (res?.ok) {
        setLogs(res.logs || []);
        if (res.logs && res.logs.length > 0) {
          if (!selectedLogId || !res.logs.some((l) => l.id === selectedLogId)) {
            setSelectedLogId(res.logs[0].id);
          }
        } else {
          setSelectedLogId(null);
          setActiveLog(null);
        }
      }
    } catch (e: any) {
      console.error("Failed to list logs:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadLogs();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, filterSessionId]);

  useEffect(() => {
    if (!selectedLogId || !open) {
      setActiveLog(null);
      return;
    }
    let cancelled = false;
    setLoadingText(true);
    window.api.logsRead({ logId: selectedLogId }).then((res) => {
      if (cancelled) return;
      setLoadingText(false);
      if (res?.ok && res.log) {
        setActiveLog(res.log);
      } else {
        setActiveLog(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedLogId, open]);

  const handleDelete = async (logId: string) => {
    if (!window.confirm(t("Удалить эту запись журнала?", "Delete this log entry?"))) return;
    const res = await window.api.logsDelete({ logId });
    if (res?.ok) {
      setToast(t("Запись удалена", "Log deleted"));
      window.setTimeout(() => setToast(""), 1200);
      void loadLogs();
    }
  };

  const handleClearAll = async () => {
    const msg = filterSessionId
      ? t("Очистить все сохранённые логи для выбранной сессии?", "Clear all saved logs for the selected session?")
      : t("Очистить весь защищённый журнал сессий?", "Clear all encrypted session logs?");
    if (!window.confirm(msg)) return;
    const res = await window.api.logsClear(filterSessionId ? { sessionId: filterSessionId } : undefined);
    if (res?.ok) {
      setToast(t("Журнал очищен", "Logs cleared"));
      window.setTimeout(() => setToast(""), 1200);
      void loadLogs();
    }
  };

  const handleCopy = async () => {
    if (!activeLog?.text) return;
    await navigator.clipboard.writeText(activeLog.text);
    setToast(t("Лог скопирован в буфер", "Log copied to clipboard"));
    window.setTimeout(() => setToast(""), 1200);
  };

  const handleExport = () => {
    if (!activeLog?.text) return;
    const blob = new Blob([activeLog.text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dmterm_log_${activeLog.host}_${activeLog.startTime}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setToast(t("Файл сохранён", "File saved"));
    window.setTimeout(() => setToast(""), 1200);
  };

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((l) => {
      const n = (l.sessionName || "").toLowerCase();
      const h = (l.host || "").toLowerCase();
      const u = (l.user || "").toLowerCase();
      const d = formatDate(l.startTime, lang).toLowerCase();
      return n.includes(q) || h.includes(q) || u.includes(q) || d.includes(q);
    });
  }, [logs, searchQuery, lang]);

  const displayedText = useMemo(() => {
    if (!activeLog?.text) return "";
    return activeLog.text;
  }, [activeLog]);

  if (!open) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: isFullscreen ? "32px 0 0 0" : 0,
        zIndex: 10000,
        background: "rgba(0,0,0,0.65)",
        backdropFilter: isFullscreen ? "none" : "blur(5px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: isFullscreen ? 0 : 16,
        boxSizing: "border-box"
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{
          width: isFullscreen ? "100vw" : "92vw",
          maxWidth: isFullscreen ? "100vw" : 980,
          height: isFullscreen ? "calc(100vh - 32px)" : "86vh",
          maxHeight: isFullscreen ? "calc(100vh - 32px)" : undefined,
          borderRadius: isFullscreen ? 0 : undefined,
          display: "flex",
          flexDirection: "column",
          gap: 10,
          padding: 16,
          boxShadow: isFullscreen ? "none" : "0 16px 40px rgba(0,0,0,0.7)",
          background: "var(--bg, #0d1117)",
          color: "var(--text)",
          boxSizing: "border-box"
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 8, borderBottom: "1px solid var(--border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 18 }}>📜</span>
            <span style={{ fontSize: 15, fontWeight: 600 }}>{t("Защищённый журнал сессий", "Encrypted Session Logs")}</span>
            <span
              style={{
                fontSize: 11,
                padding: "2px 8px",
                borderRadius: 4,
                background: "rgba(40, 167, 69, 0.15)",
                color: "#4ade80",
                border: "1px solid rgba(40, 167, 69, 0.3)",
                display: "inline-flex",
                alignItems: "center",
                gap: 4
              }}
            >
              🔒 AES-256 Encrypted
            </span>
            {toast && (
              <span style={{ fontSize: 12, color: "#6eb8ff", background: "rgba(78, 161, 255, 0.15)", padding: "2px 8px", borderRadius: 4 }}>
                {toast}
              </span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              className="iconBtn"
              onClick={() => setIsFullscreen((v) => !v)}
              title={isFullscreen ? t("Восстановить размер окна", "Restore window size") : t("Развернуть во весь экран", "Toggle fullscreen")}
              style={{ fontSize: 14, padding: "2px 8px" }}
            >
              {isFullscreen ? "🗗" : "⛶"}
            </button>
            <button type="button" className="iconBtn" onClick={onClose} style={{ fontSize: 18, padding: "2px 8px" }}>
              ×
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flex: "0 0 260px" }}>
            <label className="muted" style={{ fontSize: 11, margin: 0, whiteSpace: "nowrap" }}>
              {t("Сервер:", "Server:")}
            </label>
            <select
              style={{ flex: 1, minWidth: 0, fontSize: 12, padding: "4px 8px" }}
              value={filterSessionId}
              onChange={(e) => setFilterSessionId(e.target.value)}
            >
              <option value="">{t(`-- Все серверы (${logs.length}) --`, `-- All servers (${logs.length}) --`)}</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name || s.host} ({s.host})
                </option>
              ))}
            </select>
          </div>

          <div style={{ flex: 1, minWidth: 180 }}>
            <input
              style={{ width: "100%", fontSize: 12, padding: "4px 8px" }}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("Поиск по журналу (хост, имя, дата)...", "Search logs (host, name, date)...")}
            />
          </div>

          <button type="button" className="btn secondary" style={{ fontSize: 12, padding: "4px 10px" }} onClick={loadLogs}>
            {t("⟳ Обновить", "⟳ Refresh")}
          </button>
          {filteredLogs.length > 0 && (
            <button
              type="button"
              className="btn secondary"
              style={{ fontSize: 11, padding: "4px 8px" }}
              onClick={toggleSelectAll}
              title={t("Выбрать все записи", "Select all logs")}
            >
              {selectedLogIds.size === filteredLogs.length && filteredLogs.length > 0 ? t("Снять выбор", "Deselect all") : t("Выбрать все", "Select all")}
            </button>
          )}
          {selectedLogIds.size > 0 && (
            <>
              <button
                type="button"
                className="btn secondary"
                style={{ fontSize: 11, padding: "4px 10px", borderColor: "rgba(56, 139, 253, 0.4)", color: "#58a6ff" }}
                onClick={handleExportSelected}
                title={t("Экспортировать выбранные записи в файл", "Export selected logs to file")}
              >
                {t(`📥 Экспорт выбранных (${selectedLogIds.size})`, `📥 Export selected (${selectedLogIds.size})`)}
              </button>
              <button
                type="button"
                className="btn danger"
                style={{ fontSize: 11, padding: "4px 10px", background: "rgba(255, 77, 79, 0.25)", borderColor: "#ff4d4f" }}
                onClick={handleDeleteSelected}
                title={t("Удалить выбранные записи", "Delete selected logs")}
              >
                {t(`🗑️ Удалить выбранные (${selectedLogIds.size})`, `🗑️ Delete selected (${selectedLogIds.size})`)}
              </button>
            </>
          )}
          {logs.length > 0 && (
            <button
              type="button"
              className="btn secondary"
              style={{ fontSize: 12, padding: "4px 10px", color: "#f87171" }}
              onClick={handleClearAll}
              title={t("Очистить все записи для текущего фильтра", "Clear all logs for current filter")}
            >
              {t("Очистить все…", "Clear all…")}
            </button>
          )}
        </div>

        {/* Main Content Area: Split 320px / 1fr */}
        <div style={{ display: "grid", gridTemplateColumns: "320px 1fr", gap: 12, flex: 1, minHeight: 0 }}>
          {/* Left: Log Entries List */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 4,
              overflowY: "auto",
              border: "1px solid var(--border)",
              borderRadius: 6,
              background: "rgba(0,0,0,0.15)",
              padding: 6
            }}
          >
            {loading ? (
              <div className="muted" style={{ padding: 20, textAlign: "center", fontSize: 12 }}>
                {t("Загрузка записей…", "Loading logs…")}
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="muted" style={{ padding: 20, textAlign: "center", fontSize: 12 }}>
                {logs.length === 0
                  ? t("Журнал пуст. Записи создаются автоматически при завершении сессий и шифруются AES-256.", "Logs are empty. Entries are created automatically when sessions end and encrypted with AES-256.")
                  : t("Ничего не найдено по фильтру.", "No logs found matching filter.")}
              </div>
            ) : (
              filteredLogs.map((log) => {
                const isSelected = selectedLogId === log.id;
                const isChecked = selectedLogIds.has(log.id);
                return (
                  <div
                    key={log.id}
                    className={`sessionItem ${isSelected ? "ctrlSelected" : ""}`}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      background: isSelected ? "rgba(78, 161, 255, 0.2)" : isChecked ? "rgba(78, 161, 255, 0.08)" : "rgba(255,255,255,0.02)",
                      border: isSelected ? "1px solid rgba(78, 161, 255, 0.5)" : isChecked ? "1px solid rgba(78, 161, 255, 0.3)" : "1px solid transparent"
                    }}
                    onClick={() => setSelectedLogId(log.id)}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            e.stopPropagation();
                            setSelectedLogIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(log.id)) next.delete(log.id);
                              else next.add(log.id);
                              return next;
                            });
                          }}
                          style={{ cursor: "pointer", flexShrink: 0 }}
                          title={t("Отметить для удаления", "Select for deletion")}
                        />
                        <span style={{ fontWeight: 600, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {log.sessionName || log.host}
                        </span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        <span className="muted" style={{ fontSize: 10 }}>
                          {formatDuration(log.durationSec, lang)}
                        </span>
                        <button
                          type="button"
                          className="iconBtn"
                          style={{ padding: "1px 5px", fontSize: 11, color: "#f87171", opacity: 0.8 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(log.id);
                          }}
                          title={t("Удалить эту запись", "Delete this log")}
                        >
                          🗑️
                        </button>
                      </div>
                    </div>
                    <div className="muted" style={{ fontSize: 11, paddingLeft: 22 }}>
                      {log.user ? `${log.user}@` : ""}{log.host}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 2, paddingLeft: 22 }}>
                      <span className="muted" style={{ fontSize: 10 }}>
                        {formatDate(log.startTime, lang)}
                      </span>
                      <span className="muted" style={{ fontSize: 10 }}>
                        {t(`${log.linesCount} строк`, `${log.linesCount} lines`)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Right: Transcript Viewer */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              border: "1px solid var(--border)",
              borderRadius: 6,
              background: "rgba(0,0,0,0.25)",
              overflow: "hidden",
              minHeight: 0
            }}
          >
            {activeLog ? (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "8px 12px",
                    background: "rgba(255,255,255,0.03)",
                    borderBottom: "1px solid var(--border)"
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {activeLog.sessionName || activeLog.host}
                      <span className="muted" style={{ fontWeight: 400, fontSize: 12, marginLeft: 8 }}>
                        ({activeLog.user ? `${activeLog.user}@` : ""}{activeLog.host})
                      </span>
                    </div>
                    <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                      {t("Начало:", "Start:")} {formatDate(activeLog.startTime, lang)} • {t("Длительность:", "Duration:")} {formatDuration(activeLog.durationSec, lang)} • {t(`${activeLog.linesCount} строк`, `${activeLog.linesCount} lines`)}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      style={{ fontSize: 11, padding: "3px 8px", width: 140 }}
                      value={inLogSearch}
                      onChange={(e) => setInLogSearch(e.target.value)}
                      placeholder={t("Поиск в тексте...", "Search in text...")}
                    />
                    <button type="button" className="btn secondary" style={{ fontSize: 11, padding: "3px 8px" }} onClick={handleCopy} title={t("Скопировать лог", "Copy log")}>
                      {t("📋 Копировать", "📋 Copy")}
                    </button>
                    <button type="button" className="btn secondary" style={{ fontSize: 11, padding: "3px 8px" }} onClick={handleExport} title={t("Сохранить в файл", "Save to file")}>
                      {t("💾 Экспорт", "💾 Export")}
                    </button>
                    <button
                      type="button"
                      className="iconBtn"
                      style={{ padding: "3px 6px", color: "#f87171" }}
                      onClick={() => handleDelete(activeLog.id)}
                      title={t("Удалить запись", "Delete log")}
                    >
                      🗑️
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    flex: 1,
                    overflowY: "auto",
                    padding: 12,
                    fontFamily: "monospace",
                    fontSize: 12,
                    lineHeight: 1.5,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-all",
                    color: "rgba(235, 240, 250, 0.9)",
                    background: "#080c12",
                    userSelect: "text"
                  }}
                >
                  {loadingText ? (
                    <div className="muted" style={{ textAlign: "center", padding: 20 }}>
                      {t("Расшифровка лога…", "Decrypting log…")}
                    </div>
                  ) : displayedText ? (
                    displayedText
                  ) : (
                    <div className="muted" style={{ textAlign: "center", padding: 20 }}>
                      {t("В этой сессии не зафиксировано вывода терминала.", "No terminal output recorded for this session.")}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  height: "100%",
                  color: "var(--muted)",
                  gap: 8,
                  fontSize: 13,
                  padding: 20,
                  textAlign: "center"
                }}
              >
                <span style={{ fontSize: 32 }}>📜</span>
                <span>{t("Выберите запись сессии слева для просмотра зашифрованного журнала", "Select a session record on the left to view encrypted transcript")}</span>
                <span style={{ fontSize: 11, maxWidth: 400 }}>
                  {t(
                    "Все действия и вывод терминала надёжно зашифрованы алгоритмом AES-256-GCM. Их невозможно просмотреть через блокнот или системные утилиты.",
                    "All terminal actions and outputs are securely encrypted using AES-256-GCM. They cannot be viewed with notepad or standard tools."
                  )}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: "flex", justifyContent: "flex-end", paddingTop: 4 }}>
          <button type="button" className="btn secondary" onClick={onClose}>
            {t("Закрыть", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
}
