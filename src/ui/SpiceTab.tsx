import React, { useState } from "react";
import type { Session } from "./models";

export type SpiceConfig = {
  type: string;
  host: string;
  port?: number;
  tlsPort?: number;
  password?: string;
  title?: string;
  proxy?: string;
  ca?: string;
  fullscreen?: boolean;
  deleteThisFile?: boolean;
  hostSubject?: string;
  toggleFullscreen?: string;
  releaseCursor?: string;
  secureAttention?: string;
  pveVmId?: string;
  pveNode?: string;
  pvePort?: number;
  raw?: string;
};

export type SpiceTabProps = {
  filePath?: string;
  config: SpiceConfig;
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

export const SpiceTab: React.FC<SpiceTabProps> = ({
  filePath,
  config,
  launchedNative = false,
  nativeCommand,
  nativeError,
  active,
  visible,
  appTheme = "dark",
  onClosePane,
  onSaveToSessions,
}) => {
  const [isLaunching, setIsLaunching] = useState(false);
  const [launchStatus, setLaunchStatus] = useState<string | null>(
    launchedNative ? "launched" : nativeError ? "error" : "idle"
  );
  const [showPassword, setShowPassword] = useState(false);
  const [savedToast, setSavedToast] = useState(false);

  const handleLaunch = async () => {
    if (!filePath) return;
    setIsLaunching(true);
    try {
      const res = await (window as any).api?.spiceLaunchViewer?.({ filePath });
      if (res?.ok) {
        setLaunchStatus("launched");
      } else {
        setLaunchStatus("error");
      }
    } catch {
      setLaunchStatus("error");
    } finally {
      setIsLaunching(false);
    }
  };

  const handleSave = () => {
    if (!onSaveToSessions) return;
    const saveHost =
      config.pveNode ||
      (config.host.startsWith("pvespiceproxy:") ? "proxmox-spice" : config.host) ||
      "127.0.0.1";
    onSaveToSessions({
      name: config.title || "SPICE VM",
      host: saveHost,
      port: config.port || config.tlsPort || config.pvePort || 5901,
      kind: "spice",
      group: "Proxmox SPICE",
      password: config.password || undefined,
    });
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2500);
  };

  const effectivePort = config.tlsPort || config.port || config.pvePort || (config.proxy ? 3128 : 5901);
  const displayHost = config.host.startsWith("pvespiceproxy:")
    ? (config.pveNode ? `Кластер Proxmox (${config.pveNode})` : "Proxmox SpiceProxy")
    : (config.host || "127.0.0.1");

  return (
    <div
      style={{
        display: visible ? "flex" : "none",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        background: appTheme === "light" ? "#f3f4f6" : "#0d1117",
        color: appTheme === "light" ? "#111827" : "#e5e7eb",
        position: "relative",
        overflow: "auto",
      }}
    >
      {/* Top Toolbar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "6px 12px",
          background: appTheme === "light" ? "#e5e7eb" : "#161b22",
          borderBottom: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
          fontSize: "12px",
          userSelect: "none",
          gap: "8px",
          zIndex: 10,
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
              background:
                launchStatus === "launched"
                  ? "rgba(34, 197, 94, 0.2)"
                  : launchStatus === "error"
                  ? "rgba(239, 68, 68, 0.2)"
                  : "rgba(234, 179, 8, 0.2)",
              color:
                launchStatus === "launched"
                  ? "#22c55e"
                  : launchStatus === "error"
                  ? "#ef4444"
                  : "#eab308",
            }}
          >
            ● {launchStatus === "launched" ? "SPICE Сессия активна" : launchStatus === "error" ? "Требуется virt-viewer" : "SPICE Файл загружен"}
          </span>

          <span style={{ fontWeight: 600, color: appTheme === "light" ? "#1f2937" : "#f0f6fc" }}>
            🖥️ {config.title || "SPICE Session"} ({displayHost}:{effectivePort})
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          {filePath && (
            <button
              type="button"
              onClick={handleLaunch}
              disabled={isLaunching}
              style={{
                padding: "3px 10px",
                background: "#2563eb",
                color: "#ffffff",
                border: "none",
                borderRadius: "4px",
                cursor: "pointer",
                fontWeight: 500,
                fontSize: "11px",
              }}
              title="Запустить окно Virt-Viewer"
            >
              {isLaunching ? "Запуск..." : "🚀 Запустить remote-viewer"}
            </button>
          )}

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
              {savedToast ? "✅ Сохранено!" : "💾 В список хостов"}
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

      {/* Main Content Area */}
      <div
        style={{
          flex: 1,
          padding: "24px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          maxWidth: "760px",
          margin: "0 auto",
          width: "100%",
          boxSizing: "border-box",
          gap: "16px",
        }}
      >
        {/* Connection Status Card */}
        <div
          style={{
            width: "100%",
            background: appTheme === "light" ? "#ffffff" : "#161b22",
            border: `1px solid ${appTheme === "light" ? "#e5e7eb" : "#30363d"}`,
            borderRadius: "8px",
            padding: "20px 24px",
            boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
            boxSizing: "border-box",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px" }}>
            <div style={{ fontSize: "32px" }}>🖥️</div>
            <div>
              <div style={{ fontSize: "17px", fontWeight: 700 }}>
                {config.title || "Виртуальная машина SPICE"}
              </div>
              <div style={{ fontSize: "12px", color: "#8b949e", marginTop: "2px" }}>
                Протокол: <b>{config.type.toUpperCase()}</b> • Сервер: <b>{displayHost}</b> • Порт: <b>{effectivePort}</b>
              </div>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "12px",
              padding: "12px",
              background: appTheme === "light" ? "#f9fafb" : "#0d1117",
              borderRadius: "6px",
              border: `1px solid ${appTheme === "light" ? "#e5e7eb" : "#21262d"}`,
              fontSize: "12px",
            }}
          >
            {config.pveVmId && (
              <div>
                <span style={{ color: "#8b949e" }}>VM / CT ID (Proxmox):</span>
                <div style={{ fontWeight: 600, marginTop: "2px", color: "#38bdf8" }}>ID {config.pveVmId}</div>
              </div>
            )}
            {config.pveNode && (
              <div>
                <span style={{ color: "#8b949e" }}>Кластерная нода:</span>
                <div style={{ fontWeight: 600, marginTop: "2px" }}>{config.pveNode}</div>
              </div>
            )}
            <div>
              <span style={{ color: "#8b949e" }}>Сервер / Хост:</span>
              <div style={{ fontWeight: 600, marginTop: "2px", wordBreak: "break-all" }}>
                {config.host.startsWith("pvespiceproxy:") ? `pvespiceproxy (${config.pveNode || "кластер"})` : config.host || "—"}
              </div>
            </div>
            <div>
              <span style={{ color: "#8b949e" }}>Порт SPICE:</span>
              <div style={{ fontWeight: 600, marginTop: "2px" }}>
                {config.tlsPort ? `${config.tlsPort} (TLS)` : config.port || config.pvePort || 5901}
              </div>
            </div>
            {config.proxy && (
              <div>
                <span style={{ color: "#8b949e" }}>SPICE Прокси (Proxy):</span>
                <div style={{ fontWeight: 600, marginTop: "2px" }}>{config.proxy}</div>
              </div>
            )}
            {config.password && (
              <div>
                <span style={{ color: "#8b949e" }}>Тикет доступа (Ticket):</span>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "2px" }}>
                  <span style={{ fontFamily: "monospace", fontSize: "11px" }}>
                    {showPassword ? config.password : "••••••••••••••••"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    style={{
                      background: "transparent",
                      border: "none",
                      cursor: "pointer",
                      fontSize: "11px",
                      opacity: 0.7,
                    }}
                  >
                    {showPassword ? "скрыть" : "показать"}
                  </button>
                </div>
              </div>
            )}
            {config.toggleFullscreen && (
              <div>
                <span style={{ color: "#8b949e" }}>Полный экран (Hotkey):</span>
                <div style={{ fontWeight: 600, marginTop: "2px" }}>{config.toggleFullscreen}</div>
              </div>
            )}
            {config.hostSubject && (
              <div style={{ gridColumn: "1 / -1" }}>
                <span style={{ color: "#8b949e" }}>Сертификат ноды (Host Subject):</span>
                <div style={{ fontWeight: 500, fontSize: "11px", fontFamily: "monospace", marginTop: "2px", wordBreak: "break-all" }}>
                  {config.hostSubject}
                </div>
              </div>
            )}
            {filePath && (
              <div style={{ gridColumn: "1 / -1" }}>
                <span style={{ color: "#8b949e" }}>Файл конфигурации (.vv):</span>
                <div
                  style={{
                    fontWeight: 500,
                    fontSize: "11px",
                    fontFamily: "monospace",
                    wordBreak: "break-all",
                    marginTop: "2px",
                  }}
                >
                  {filePath}
                </div>
              </div>
            )}
          </div>

          {/* Action Row */}
          <div style={{ display: "flex", gap: "10px", marginTop: "16px", flexWrap: "wrap" }}>
            {filePath && (
              <button
                type="button"
                onClick={handleLaunch}
                disabled={isLaunching}
                style={{
                  padding: "8px 18px",
                  background: "#2563eb",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "6px",
                  cursor: "pointer",
                  fontWeight: 600,
                  fontSize: "13px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                🚀 {isLaunching ? "Запуск..." : "Открыть окно Virt-Viewer"}
              </button>
            )}

            {nativeCommand && (
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "11px",
                  color: "#22c55e",
                  padding: "6px 12px",
                  background: "rgba(34, 197, 94, 0.1)",
                  borderRadius: "6px",
                }}
              >
                ✓ Запущено через: <code>{nativeCommand}</code>
              </div>
            )}
          </div>
        </div>

        {/* Virt-Viewer Help Card if not installed */}
        {launchStatus === "error" && (
          <div
            style={{
              width: "100%",
              background: "rgba(239, 68, 68, 0.08)",
              border: "1px solid rgba(239, 68, 68, 0.3)",
              borderRadius: "8px",
              padding: "16px 20px",
              boxSizing: "border-box",
              fontSize: "13px",
            }}
          >
            <div style={{ fontWeight: 600, color: "#ef4444", marginBottom: "8px", fontSize: "14px" }}>
              ⚠️ Клиент Virt-Viewer не найден в системе
            </div>
            <p style={{ margin: "0 0 10px 0", lineHeight: 1.4, color: "#d1d5db" }}>
              Для прямого открытия графического рабочего стола SPICE из файла <code>.vv</code> требуется утилита{" "}
              <b>virt-viewer</b> (<code>remote-viewer</code>):
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div
                style={{
                  background: appTheme === "light" ? "#ffffff" : "#0d1117",
                  padding: "8px 12px",
                  borderRadius: "4px",
                  fontFamily: "monospace",
                  fontSize: "12px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                }}
              >
                <span>sudo apt install virt-viewer</span>
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText("sudo apt install virt-viewer")}
                  style={{
                    padding: "2px 8px",
                    fontSize: "11px",
                    cursor: "pointer",
                    background: "#2563eb",
                    color: "#fff",
                    border: "none",
                    borderRadius: "4px",
                  }}
                >
                  Копировать
                </button>
              </div>
              <div style={{ fontSize: "11px", color: "#8b949e" }}>
                После установки нажмите кнопку <b>«Запустить remote-viewer»</b> выше.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
