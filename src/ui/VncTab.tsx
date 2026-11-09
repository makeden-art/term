import React, { useEffect, useRef, useState, useCallback } from "react";
import RFB from "@novnc/novnc";
import type { Session } from "./models";

export type VncTabProps = {
  session: Session;
  active: boolean;
  visible: boolean;
  appTheme?: "dark" | "light";
  onClosePane?: () => void;
  onCloseGroup?: () => void;
};

export const VncTab: React.FC<VncTabProps> = ({
  session,
  active,
  visible,
  appTheme = "dark",
  onClosePane,
  onCloseGroup,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<any>(null);
  const proxyIdRef = useRef<string | null>(null);

  const [status, setStatus] = useState<"connecting" | "connected" | "disconnected" | "error" | "password_required">("connecting");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [desktopName, setDesktopName] = useState<string>(session.name || session.host);
  const [scaleMode, setScaleMode] = useState<"fit" | "actual">("fit");
  const [viewOnly, setViewOnly] = useState<boolean>(false);
  const [showClipboardDialog, setShowClipboardDialog] = useState<boolean>(false);
  const [clipboardText, setClipboardText] = useState<string>("");
  const [promptPassword, setPromptPassword] = useState<string>("");
  const [requiresAuth, setRequiresAuth] = useState<boolean>(false);

  const cleanupConnection = useCallback(() => {
    if (rfbRef.current) {
      try {
        rfbRef.current.disconnect();
      } catch {}
      rfbRef.current = null;
    }
    if (proxyIdRef.current) {
      const pid = proxyIdRef.current;
      proxyIdRef.current = null;
      try {
        (window as any).api?.vncStopProxy?.({ proxyId: pid });
      } catch {}
    }
  }, []);

  const connect = useCallback(async (customPassword?: string) => {
    cleanupConnection();
    setStatus("connecting");
    setErrorMessage("");

    try {
      const host = session.host || "127.0.0.1";
      const port = Number(session.port) || 5900;
      const api = (window as any).api;

      if (!api?.vncStartProxy) {
        setStatus("error");
        setErrorMessage("VNC Proxy API is not available in Electron.");
        return;
      }

      const proxyRes = await api.vncStartProxy({ host, port });
      if (proxyRes.error || !proxyRes.wsPort) {
        setStatus("error");
        setErrorMessage(proxyRes.error || "Failed to start local VNC proxy.");
        return;
      }

      proxyIdRef.current = proxyRes.proxyId;

      if (!containerRef.current) return;
      containerRef.current.innerHTML = "";

      const wsUrl = `ws://127.0.0.1:${proxyRes.wsPort}?token=${proxyRes.token}`;
      const password = customPassword ?? (session.password || "");

      const rfb = new RFB(containerRef.current, wsUrl, {
        credentials: { password },
        wsProtocols: ["binary"],
      });

      rfb.scaleViewport = scaleMode === "fit";
      rfb.resizeSession = true;
      rfb.viewOnly = viewOnly;
      rfbRef.current = rfb;

      rfb.addEventListener("connect", () => {
        setStatus("connected");
        setRequiresAuth(false);
      });

      rfb.addEventListener("disconnect", (e: any) => {
        setStatus("disconnected");
        if (e?.detail?.clean === false) {
          setErrorMessage(e?.detail?.reason || "Connection lost unexpectedly");
        }
      });

      rfb.addEventListener("credentialsrequired", () => {
        setStatus("password_required");
        setRequiresAuth(true);
      });

      rfb.addEventListener("securityfailure", (e: any) => {
        setStatus("error");
        setErrorMessage(e?.detail?.reason || "VNC Authentication failed. Check password.");
      });

      rfb.addEventListener("desktopname", (e: any) => {
        if (e?.detail?.name) {
          setDesktopName(e.detail.name);
        }
      });

      rfb.addEventListener("clipboard", (e: any) => {
        if (e?.detail?.text && navigator.clipboard) {
          navigator.clipboard.writeText(e.detail.text).catch(() => {});
        }
      });
    } catch (err: any) {
      setStatus("error");
      setErrorMessage(String(err?.message || err));
    }
  }, [cleanupConnection, scaleMode, session.host, session.password, session.port, viewOnly]);

  useEffect(() => {
    connect();
    return () => {
      cleanupConnection();
    };
  }, []);

  // Update scaleViewport when scaleMode changes
  useEffect(() => {
    if (rfbRef.current) {
      rfbRef.current.scaleViewport = scaleMode === "fit";
    }
  }, [scaleMode]);

  // Update viewOnly
  useEffect(() => {
    if (rfbRef.current) {
      rfbRef.current.viewOnly = viewOnly;
    }
  }, [viewOnly]);

  const handleSendCtrlAltDel = () => {
    if (rfbRef.current) {
      rfbRef.current.sendCtrlAltDel();
    }
  };

  const handleToggleFullscreen = () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      containerRef.current.requestFullscreen().catch(() => {});
    }
  };

  const handleSendClipboard = () => {
    if (rfbRef.current && clipboardText) {
      rfbRef.current.clipboardPasteFrom(clipboardText);
      setShowClipboardDialog(false);
      setClipboardText("");
    }
  };

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (rfbRef.current) {
      rfbRef.current.sendCredentials({ password: promptPassword });
      setRequiresAuth(false);
    } else {
      connect(promptPassword);
    }
  };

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
        overflow: "hidden",
      }}
    >
      {/* VNC Toolbar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "4px 8px",
          background: appTheme === "light" ? "#e5e7eb" : "#161b22",
          borderBottom: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
          fontSize: "12px",
          userSelect: "none",
          flexWrap: "wrap",
          gap: "6px",
          zIndex: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          {/* Status badge */}
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "2px 6px",
              borderRadius: "4px",
              fontWeight: 500,
              fontSize: "11px",
              background:
                status === "connected"
                  ? "rgba(34, 197, 94, 0.2)"
                  : status === "connecting"
                  ? "rgba(234, 179, 8, 0.2)"
                  : "rgba(239, 68, 68, 0.2)",
              color:
                status === "connected"
                  ? "#22c55e"
                  : status === "connecting"
                  ? "#eab308"
                  : "#ef4444",
            }}
          >
            ● {status === "connected" ? "VNC В сети" : status === "connecting" ? "Подключение..." : "Отключено"}
          </span>

          <span style={{ fontWeight: 600, color: appTheme === "light" ? "#1f2937" : "#f0f6fc" }}>
            {desktopName} ({session.host}:{session.port || 5900})
          </span>
        </div>

        {/* Toolbar Action Buttons */}
        <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          <button
            type="button"
            onClick={handleSendCtrlAltDel}
            disabled={status !== "connected"}
            style={{
              padding: "3px 8px",
              background: appTheme === "light" ? "#ffffff" : "#21262d",
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              borderRadius: "4px",
              cursor: status === "connected" ? "pointer" : "default",
              opacity: status === "connected" ? 1 : 0.5,
              color: "inherit",
              fontSize: "11px",
            }}
            title="Отправить комбинацию Ctrl+Alt+Del"
          >
            ⌨️ Ctrl+Alt+Del
          </button>

          <button
            type="button"
            onClick={() => setScaleMode(scaleMode === "fit" ? "actual" : "fit")}
            style={{
              padding: "3px 8px",
              background: appTheme === "light" ? "#ffffff" : "#21262d",
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              borderRadius: "4px",
              cursor: "pointer",
              color: "inherit",
              fontSize: "11px",
            }}
            title="Переключить масштаб (По окну / 100%)"
          >
            🔍 {scaleMode === "fit" ? "Масштаб: По окну" : "Масштаб: 100%"}
          </button>

          <button
            type="button"
            onClick={() => setViewOnly(!viewOnly)}
            style={{
              padding: "3px 8px",
              background: viewOnly ? "rgba(59, 130, 246, 0.2)" : (appTheme === "light" ? "#ffffff" : "#21262d"),
              border: `1px solid ${viewOnly ? "#3b82f6" : (appTheme === "light" ? "#d1d5db" : "#30363d")}`,
              borderRadius: "4px",
              cursor: "pointer",
              color: viewOnly ? "#3b82f6" : "inherit",
              fontSize: "11px",
            }}
            title="Режим только просмотр (блокировка ввода)"
          >
            👁️ {viewOnly ? "Только просмотр" : "Управление"}
          </button>

          <button
            type="button"
            onClick={() => setShowClipboardDialog(true)}
            disabled={status !== "connected"}
            style={{
              padding: "3px 8px",
              background: appTheme === "light" ? "#ffffff" : "#21262d",
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              borderRadius: "4px",
              cursor: status === "connected" ? "pointer" : "default",
              opacity: status === "connected" ? 1 : 0.5,
              color: "inherit",
              fontSize: "11px",
            }}
            title="Отправить текст в буфер обмена удалённого хоста"
          >
            📋 Буфер
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            style={{
              padding: "3px 8px",
              background: appTheme === "light" ? "#ffffff" : "#21262d",
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              borderRadius: "4px",
              cursor: "pointer",
              color: "inherit",
              fontSize: "11px",
            }}
            title="Полноэкранный режим"
          >
            🔲
          </button>

          <button
            type="button"
            onClick={() => connect()}
            style={{
              padding: "3px 8px",
              background: appTheme === "light" ? "#ffffff" : "#21262d",
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              borderRadius: "4px",
              cursor: "pointer",
              color: "inherit",
              fontSize: "11px",
            }}
            title="Переподключиться"
          >
            🔄
          </button>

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

      {/* Main Canvas Host Container */}
      <div
        ref={containerRef}
        tabIndex={0}
        style={{
          flex: 1,
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: scaleMode === "fit" ? "hidden" : "auto",
          outline: "none",
          position: "relative",
          background: "#000000",
        }}
      />

      {/* Disconnected / Error Overlay */}
      {status !== "connected" && !requiresAuth && (
        <div
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            background: appTheme === "light" ? "rgba(255, 255, 255, 0.95)" : "rgba(22, 27, 34, 0.95)",
            padding: "24px 32px",
            borderRadius: "8px",
            boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
            border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
            textAlign: "center",
            maxWidth: "400px",
            zIndex: 20,
          }}
        >
          {status === "connecting" && (
            <>
              <div style={{ fontSize: "28px", marginBottom: "12px" }}>⏳</div>
              <div style={{ fontWeight: 600, fontSize: "16px" }}>Подключение к VNC...</div>
              <div style={{ fontSize: "12px", color: "#8b949e", marginTop: "4px" }}>
                {session.host}:{session.port || 5900}
              </div>
            </>
          )}
          {status === "error" && (
            <>
              <div style={{ fontSize: "28px", marginBottom: "12px" }}>❌</div>
              <div style={{ fontWeight: 600, fontSize: "16px", color: "#ef4444" }}>Ошибка подключения</div>
              <div style={{ fontSize: "13px", marginTop: "8px", wordBreak: "break-word" }}>
                {errorMessage || "Не удалось установить связь с VNC сервером."}
              </div>
              <button
                type="button"
                onClick={() => connect()}
                style={{
                  marginTop: "16px",
                  padding: "6px 16px",
                  background: "#2563eb",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "4px",
                  cursor: "pointer",
                  fontWeight: 500,
                }}
              >
                Повторить попытку
              </button>
            </>
          )}
          {status === "disconnected" && (
            <>
              <div style={{ fontSize: "28px", marginBottom: "12px" }}>🔌</div>
              <div style={{ fontWeight: 600, fontSize: "16px" }}>Соединение разорвано</div>
              {errorMessage && (
                <div style={{ fontSize: "12px", color: "#8b949e", marginTop: "4px" }}>{errorMessage}</div>
              )}
              <button
                type="button"
                onClick={() => connect()}
                style={{
                  marginTop: "16px",
                  padding: "6px 16px",
                  background: "#2563eb",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "4px",
                  cursor: "pointer",
                  fontWeight: 500,
                }}
              >
                Подключиться снова
              </button>
            </>
          )}
        </div>
      )}

      {/* Password Prompt Modal */}
      {requiresAuth && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 30,
          }}
        >
          <form
            onSubmit={handlePasswordSubmit}
            style={{
              background: appTheme === "light" ? "#ffffff" : "#161b22",
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              padding: "20px 24px",
              borderRadius: "8px",
              width: "320px",
              boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
            }}
          >
            <div style={{ fontWeight: 600, fontSize: "15px", marginBottom: "8px" }}>
              🔒 Требуется пароль VNC
            </div>
            <div style={{ fontSize: "12px", color: "#8b949e", marginBottom: "12px" }}>
              Сервер {session.host}:{session.port || 5900} запрашивает аутентификацию.
            </div>
            <input
              type="password"
              autoFocus
              value={promptPassword}
              onChange={(e) => setPromptPassword(e.target.value)}
              placeholder="Введите VNC пароль..."
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: "4px",
                border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                background: appTheme === "light" ? "#f9fafb" : "#0d1117",
                color: "inherit",
                fontSize: "13px",
                marginBottom: "16px",
                boxSizing: "border-box",
              }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button
                type="button"
                onClick={() => setRequiresAuth(false)}
                style={{
                  padding: "6px 12px",
                  borderRadius: "4px",
                  border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                  background: "transparent",
                  color: "inherit",
                  cursor: "pointer",
                }}
              >
                Отмена
              </button>
              <button
                type="submit"
                style={{
                  padding: "6px 14px",
                  borderRadius: "4px",
                  border: "none",
                  background: "#2563eb",
                  color: "#ffffff",
                  cursor: "pointer",
                  fontWeight: 500,
                }}
              >
                Войти
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Clipboard Send Modal */}
      {showClipboardDialog && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 30,
          }}
        >
          <div
            style={{
              background: appTheme === "light" ? "#ffffff" : "#161b22",
              border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
              padding: "20px 24px",
              borderRadius: "8px",
              width: "420px",
              boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
            }}
          >
            <div style={{ fontWeight: 600, fontSize: "15px", marginBottom: "8px" }}>
              📋 Отправка текста в удалённый буфер
            </div>
            <div style={{ fontSize: "12px", color: "#8b949e", marginBottom: "12px" }}>
              Вставьте текст, который нужно передать в буфер обмена VNC сервера:
            </div>
            <textarea
              autoFocus
              rows={5}
              value={clipboardText}
              onChange={(e) => setClipboardText(e.target.value)}
              placeholder="Вставьте текст сюда..."
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: "4px",
                border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                background: appTheme === "light" ? "#f9fafb" : "#0d1117",
                color: "inherit",
                fontSize: "13px",
                marginBottom: "16px",
                boxSizing: "border-box",
                resize: "vertical",
              }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button
                type="button"
                onClick={() => setShowClipboardDialog(false)}
                style={{
                  padding: "6px 12px",
                  borderRadius: "4px",
                  border: `1px solid ${appTheme === "light" ? "#d1d5db" : "#30363d"}`,
                  background: "transparent",
                  color: "inherit",
                  cursor: "pointer",
                }}
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleSendClipboard}
                style={{
                  padding: "6px 14px",
                  borderRadius: "4px",
                  border: "none",
                  background: "#2563eb",
                  color: "#ffffff",
                  cursor: "pointer",
                  fontWeight: 500,
                }}
              >
                Отправить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
