import React, { useState } from "react";
import type { Session } from "./models";
import type { RdpConfig } from "./rdpParser";

export type RdpTabProps = {
  paneId?: string;
  filePath?: string;
  config: RdpConfig;
  launchedNative?: boolean;
  nativeCommand?: string;
  nativeError?: string;
  active: boolean;
  visible: boolean;
  appTheme?: "dark" | "light";
  onClosePane?: () => void;
  onCloseGroup?: () => void;
  onSaveToSessions?: (session: Partial<Session>) => void;
};

export const RdpTab: React.FC<RdpTabProps> = ({
  filePath,
  config,
  launchedNative = false,
  nativeCommand,
  nativeError,
  visible,
  appTheme = "dark",
  onClosePane,
  onSaveToSessions,
}) => {
  const [isLaunching, setIsLaunching] = useState(false);
  const [launchSuccess, setLaunchSuccess] = useState(launchedNative);
  const [errorMessage, setErrorMessage] = useState(nativeError || "");
  const [usedCommand, setUsedCommand] = useState(nativeCommand || "");
  const [showDetails, setShowDetails] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [copiedInstallCmd, setCopiedInstallCmd] = useState(false);

  const handleLaunch = async () => {
    setIsLaunching(true);
    setErrorMessage("");
    try {
      const api = (window as any).api;
      if (!api?.rdpLaunchViewer) {
        setErrorMessage("RDP API не доступен в Electron.");
        return;
      }
      const res = await api.rdpLaunchViewer({
        filePath,
        config
      });
      if (res?.launched) {
        setLaunchSuccess(true);
        setUsedCommand(res.command || "");
      } else {
        setErrorMessage(res?.error || "Не удалось запустить RDP клиент.");
      }
    } catch (err: any) {
      setErrorMessage(String(err?.message || err));
    } finally {
      setIsLaunching(false);
    }
  };

  const handleSave = () => {
    if (!onSaveToSessions) return;
    onSaveToSessions({
      name: config.title || `RDP ${config.host}`,
      host: config.host || "127.0.0.1",
      port: config.port || 3389,
      kind: "rdp",
      group: "RDP",
      user: config.user || undefined,
      password: config.password || undefined,
      domain: config.domain || undefined,
    } as any);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2500);
  };

  const isLinux = typeof navigator !== "undefined" && /linux/i.test(navigator.userAgent);
  const installCmd = "sudo apt update && sudo apt install freerdp2-x11";

  const handleCopyInstallCmd = () => {
    navigator.clipboard?.writeText(installCmd);
    setCopiedInstallCmd(true);
    setTimeout(() => setCopiedInstallCmd(false), 2500);
  };

  return (
    <div
      style={{
        display: visible ? "flex" : "none",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        background: appTheme === "light" ? "#f3f4f6" : "#0a0c10",
        color: appTheme === "light" ? "#111827" : "#e5e7eb",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* Top Toolbar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "5px 12px",
          background: appTheme === "light" ? "#e5e7eb" : "#161b22",
          borderBottom: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
          fontSize: "12px",
          userSelect: "none",
          gap: "8px",
          zIndex: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "2px 8px",
              borderRadius: "4px",
              fontWeight: 600,
              fontSize: "11px",
              background: launchSuccess
                ? "rgba(34, 197, 94, 0.2)"
                : errorMessage
                ? "rgba(239, 68, 68, 0.2)"
                : "rgba(59, 130, 246, 0.2)",
              color: launchSuccess
                ? "#22c55e"
                : errorMessage
                ? "#ef4444"
                : "#60a5fa",
            }}
          >
            ● {launchSuccess ? "RDP Запущено" : errorMessage ? "Ошибка RDP" : "RDP Готов"}
          </span>

          <span style={{ fontWeight: 600, color: appTheme === "light" ? "#1f2937" : "#f0f6fc" }}>
            🖥️ {config.title || "RDP Session"}
          </span>
          <span style={{ color: "#8b949e", fontSize: "11px" }}>
            ({config.host}:{config.port || 3389})
          </span>
          {config.user && (
            <span
              style={{
                fontSize: "11px",
                background: appTheme === "light" ? "#d1d5db" : "#21262d",
                padding: "1px 6px",
                borderRadius: "3px",
                color: "#8b949e"
              }}
            >
              👤 {config.domain ? `${config.domain}\\` : ""}{config.user}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <button
            type="button"
            onClick={handleLaunch}
            disabled={isLaunching}
            style={{
              padding: "3px 10px",
              background: "#2563eb",
              border: "1px solid #1d4ed8",
              borderRadius: "4px",
              cursor: "pointer",
              color: "#ffffff",
              fontSize: "11px",
              fontWeight: 600,
            }}
            title="Запустить подключение RDP в окне (FreeRDP / mstsc)"
          >
            {isLaunching ? "Запуск…" : "🚀 Запустить RDP"}
          </button>

          <button
            type="button"
            onClick={() => setShowDetails(!showDetails)}
            style={{
              padding: "3px 8px",
              background: showDetails ? "#2563eb" : (appTheme === "light" ? "#ffffff" : "#21262d"),
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              borderRadius: "4px",
              cursor: "pointer",
              color: showDetails ? "#ffffff" : "inherit",
              fontSize: "11px",
            }}
            title="Показать / скрыть параметры подключения"
          >
            ℹ️
          </button>

          {onSaveToSessions && (
            <button
              type="button"
              onClick={handleSave}
              style={{
                padding: "3px 8px",
                background: appTheme === "light" ? "#ffffff" : "#21262d",
                border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                borderRadius: "4px",
                cursor: "pointer",
                color: "inherit",
                fontSize: "11px",
              }}
              title="Сохранить подключение в боковую панель серверов"
            >
              {savedToast ? "✅ Сохранено!" : "💾 В список"}
            </button>
          )}

          {onClosePane && (
            <button
              type="button"
              onClick={onClosePane}
              style={{
                padding: "3px 8px",
                background: "transparent",
                border: "none",
                cursor: "pointer",
                color: "#ef4444",
                fontSize: "13px",
                fontWeight: "bold",
              }}
              title="Закрыть панель"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Optional Details Overlay / Banner */}
      {showDetails && (
        <div
          style={{
            padding: "12px 16px",
            background: appTheme === "light" ? "#f9fafb" : "#161b22",
            borderBottom: `1px solid ${appTheme === "light" ? "#e5e7eb" : "#30363d"}`,
            fontSize: "11px",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            gap: "8px",
            flexShrink: 0,
          }}
        >
          <div>
            <span style={{ color: "#8b949e" }}>Хост:</span> <b>{config.host}</b>
          </div>
          <div>
            <span style={{ color: "#8b949e" }}>Порт RDP:</span> <b>{config.port || 3389}</b>
          </div>
          <div>
            <span style={{ color: "#8b949e" }}>Пользователь:</span> <b>{config.user || "—"}</b>
          </div>
          <div>
            <span style={{ color: "#8b949e" }}>Домен:</span> <b>{config.domain || "—"}</b>
          </div>
          <div>
            <span style={{ color: "#8b949e" }}>Разрешение:</span>{" "}
            <b>{config.desktopWidth && config.desktopHeight ? `${config.desktopWidth}x${config.desktopHeight}` : "Авто / Dynamic"}</b>
          </div>
          {usedCommand && (
            <div style={{ gridColumn: "1 / -1" }}>
              <span style={{ color: "#8b949e" }}>Команда запуска:</span> <code style={{ fontSize: "10px" }}>{usedCommand}</code>
            </div>
          )}
        </div>
      )}

      {/* Main Container */}
      <div
        style={{
          flex: 1,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          padding: "24px",
          background: appTheme === "light" ? "#f3f4f6" : "#0d1117",
          overflow: "auto",
        }}
      >
        <div
          style={{
            maxWidth: "560px",
            width: "100%",
            background: appTheme === "light" ? "#ffffff" : "#161b22",
            border: `1px solid ${appTheme === "light" ? "#e5e7eb" : "#30363d"}`,
            borderRadius: "10px",
            padding: "24px",
            boxShadow: "0 10px 25px rgba(0, 0, 0, 0.25)",
            display: "flex",
            flexDirection: "column",
            gap: "16px",
          }}
        >
          {/* Card Header */}
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div
              style={{
                width: "48px",
                height: "48px",
                borderRadius: "8px",
                background: "rgba(37, 99, 235, 0.15)",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                fontSize: "24px",
              }}
            >
              🖥️
            </div>
            <div>
              <div style={{ fontSize: "16px", fontWeight: 600, color: appTheme === "light" ? "#111827" : "#f0f6fc" }}>
                {config.title || "Подключение RDP"}
              </div>
              <div style={{ fontSize: "12px", color: "#8b949e" }}>
                Протокол Remote Desktop Protocol (Windows Server / 10 / 11 / xrdp)
              </div>
            </div>
          </div>

          {/* Grid Parameters */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "10px",
              background: appTheme === "light" ? "#f9fafb" : "#0d1117",
              border: `1px solid ${appTheme === "light" ? "#e5e7eb" : "#21262d"}`,
              borderRadius: "6px",
              padding: "12px 14px",
              fontSize: "12px",
            }}
          >
            <div>
              <span style={{ color: "#8b949e" }}>Сервер / Хост:</span>
              <div style={{ fontWeight: 600, marginTop: "2px" }}>{config.host}:{config.port || 3389}</div>
            </div>
            <div>
              <span style={{ color: "#8b949e" }}>Аутентификация:</span>
              <div style={{ fontWeight: 600, marginTop: "2px", color: "#60a5fa" }}>NLA / CredSSP / TLS</div>
            </div>
            <div>
              <span style={{ color: "#8b949e" }}>Пользователь:</span>
              <div style={{ fontWeight: 600, marginTop: "2px" }}>{config.user || "Запрос при входе"}</div>
            </div>
            <div>
              <span style={{ color: "#8b949e" }}>Домен:</span>
              <div style={{ fontWeight: 600, marginTop: "2px" }}>{config.domain || "—"}</div>
            </div>
            <div>
              <span style={{ color: "#8b949e" }}>Буфер обмена:</span>
              <div style={{ fontWeight: 600, marginTop: "2px", color: "#22c55e" }}>Двунаправленный</div>
            </div>
            <div>
              <span style={{ color: "#8b949e" }}>Разрешение экрана:</span>
              <div style={{ fontWeight: 600, marginTop: "2px" }}>
                {config.desktopWidth && config.desktopHeight ? `${config.desktopWidth}x${config.desktopHeight}` : "Динамическое"}
              </div>
            </div>
          </div>

          {/* Error Message */}
          {errorMessage && (
            <div
              style={{
                fontSize: "12px",
                color: "#fca5a5",
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.3)",
                borderRadius: "6px",
                padding: "10px 12px",
              }}
            >
              ⚠️ {errorMessage}
            </div>
          )}

          {/* Linux FreeRDP Hint */}
          {isLinux && errorMessage && (
            <div
              style={{
                fontSize: "11px",
                background: "rgba(234, 179, 8, 0.1)",
                border: "1px solid rgba(234, 179, 8, 0.3)",
                borderRadius: "6px",
                padding: "10px 12px",
                color: "#fbbf24",
                display: "flex",
                flexDirection: "column",
                gap: "6px",
              }}
            >
              <div>💡 <b>Для работы RDP в Linux требуется пакет FreeRDP:</b></div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  background: "rgba(0, 0, 0, 0.3)",
                  padding: "4px 8px",
                  borderRadius: "4px",
                  fontFamily: "monospace",
                }}
              >
                <span>{installCmd}</span>
                <button
                  type="button"
                  onClick={handleCopyInstallCmd}
                  style={{
                    background: "#2563eb",
                    border: "none",
                    borderRadius: "3px",
                    color: "#fff",
                    fontSize: "10px",
                    padding: "2px 8px",
                    cursor: "pointer",
                  }}
                >
                  {copiedInstallCmd ? "✓ Скопировано" : "Копировать"}
                </button>
              </div>
            </div>
          )}

          {/* Launch Success Status */}
          {launchSuccess && (
            <div
              style={{
                fontSize: "12px",
                color: "#86efac",
                background: "rgba(34, 197, 94, 0.1)",
                border: "1px solid rgba(34, 197, 94, 0.3)",
                borderRadius: "6px",
                padding: "10px 12px",
                textAlign: "center",
              }}
            >
              🚀 Подключение RDP активно в нативном графическом окне.
            </div>
          )}

          {/* Action Buttons */}
          <div style={{ display: "flex", gap: "10px", marginTop: "4px" }}>
            <button
              type="button"
              onClick={handleLaunch}
              disabled={isLaunching}
              style={{
                flex: 1,
                padding: "10px 16px",
                background: "#2563eb",
                color: "#ffffff",
                border: "none",
                borderRadius: "6px",
                cursor: "pointer",
                fontSize: "13px",
                fontWeight: 600,
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                gap: "8px",
              }}
            >
              {isLaunching ? "Запуск RDP…" : "🚀 Запустить сессию RDP"}
            </button>

            {onSaveToSessions && (
              <button
                type="button"
                onClick={handleSave}
                style={{
                  padding: "10px 16px",
                  background: appTheme === "light" ? "#ffffff" : "#21262d",
                  color: "inherit",
                  border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                  borderRadius: "6px",
                  cursor: "pointer",
                  fontSize: "13px",
                  fontWeight: 500,
                }}
              >
                {savedToast ? "✅ Сохранено" : "💾 В хосты"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
